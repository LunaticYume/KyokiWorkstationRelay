import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { judgeFingerprint } from './account.js'
import { hashText } from './hash.js'
import { readIndex } from './index-store.js'
import { isSafeId, safeChildPath } from './ids.js'
import { publishedMeta } from './metadata-sync.js'
import { isV2, migrateDoc, publishDoc } from './groups.js'
import { readStreamToPart, resolveInside } from './transfer.js'
import { importBundle, listArchived, readArchived } from './session-sync/index.js'

/**
 * The LAN side of a peer: an authenticated HTTP(S) service that publishes one
 * share's manifest and serves its files.
 *
 * Two deliberate choices:
 * - TLS is used whenever the user supplies a certificate. Without one the
 *   service is plain HTTP, which is why the page warns and why WebDAV/SFTP or a
 *   TLS-terminating reverse proxy is the recommended route off-LAN. Inventing a
 *   private CA here would add a trust ceremony without adding real security.
 * - Every request is authenticated by a paired device token, and every path is
 *   resolved inside the share root, so a stolen token still cannot read outside
 *   the share it was paired for.
 */

const PAIRING_TTL_MS = 2 * 60 * 1000
const MAX_BODY_BYTES = 512 * 1024 * 1024
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 8

/** One-time pairing windows, held in memory only: a code never touches disk. */
const pairingWindows = new Map()

function tokenDigest(token) {
  return hashText(String(token))
}

export function openPairingWindow({ shareId = null, label = null, expectedFingerprint = null, ttlMs = PAIRING_TTL_MS } = {}) {
  const code = crypto.randomBytes(32).toString('base64url')
  const expiresAt = Date.now() + Math.min(Math.max(ttlMs, 10_000), 600_000)
  const suppliedFingerprint = typeof expectedFingerprint === 'function' ? expectedFingerprint(code) : expectedFingerprint
  const expected = typeof suppliedFingerprint === 'string' && suppliedFingerprint !== '' ? suppliedFingerprint : null
  const window = { code, digest: tokenDigest(code), expiresAt, shareId, label, expectedFingerprint: expected }
  pairingWindows.set(window.digest, window)
  return { code, expiresAt, shareId, label, expectedFingerprint: expected }
}

export function closePairingWindows() {
  pairingWindows.clear()
}

/** Whether a live window exists for this code, without consuming it. */
export function isPairingCodeActive(code) {
  const now = Date.now()
  const window = pairingWindows.get(tokenDigest(String(code ?? '')))
  return Boolean(window && window.expiresAt > now)
}

/** Consume a code exactly once. An expired or unknown code is the same answer. */
export function claimPairingCode(code) {
  const now = Date.now()
  for (const [digest, window] of pairingWindows) {
    if (window.expiresAt <= now) pairingWindows.delete(digest)
  }
  const digest = tokenDigest(String(code ?? ''))
  const window = pairingWindows.get(digest)
  if (!window) return null
  pairingWindows.delete(digest)
  if (window.expiresAt <= now) return null
  return window
}

function json(response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) })
  response.end(body)
}

function readBody(request, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    request.on('data', (chunk) => {
      total += chunk.length
      if (total > limit) {
        reject(new Error('request body too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

/** Stream a bounded request body without buffering it in memory. */
async function* limitedBody(request, limit = MAX_BODY_BYTES) {
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > limit) throw new Error('request body too large')
    yield chunk
  }
}

export function createPeerServer({ store, engine, config, logger = console, onBackgroundImport = null, getWorkspaceOffers = null, appVersion = null }) {
  const attempts = new Map()
  let server = null

  function rateLimited(remote) {
    const now = Date.now()
    const record = attempts.get(remote) ?? { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS }
    if (now > record.resetAt) {
      record.count = 0
      record.resetAt = now + RATE_LIMIT_WINDOW_MS
    }
    record.count += 1
    attempts.set(remote, record)
    return record.count > RATE_LIMIT_MAX
  }

  function authenticate(request) {
    const header = request.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (token === '') return null
    const digest = tokenDigest(token)
    const peers = store.readPeers().peers ?? []
    const match = peers.find((peer) => peer.tokenDigest && peer.tokenDigest === digest)
    return match ?? null
  }

  function shareFor(peer, shareId) {
    const shares = store.readShares().shares ?? []
    const share = shares.find((entry) => entry.shareId === shareId)
    if (!share) return null
    // Pairing matches devices, never individual folders: any valid device token
    // may reach every share this host currently offers. Per-share sync is
    // controlled by directions on the share and the endpoint's enabled switch.
    return share
  }

  async function manifestFor(share) {
    const dir = safeChildPath(store.root, 'shares', share.shareId)
    if (!dir) throw new Error(`relay peer: invalid shareId '${String(share.shareId)}'`)
    // A peer asks right after something may have changed here, so the index is
    // refreshed on demand instead of trusting whatever the last cycle saw.
    if (typeof engine.ensureScanned === 'function') await engine.ensureScanned(share, 2000)
    else await engine.scanShare(share)
    const index = readIndex(dir, share.shareId, engine.deviceId)
    const files = {}
    for (const [rel, entry] of Object.entries(index.files)) {
      if (entry?.deleted || typeof entry.hash !== 'string') continue
      files[rel] = { hash: entry.hash, size: entry.size ?? 0, mtime: entry.mtime ?? 0 }
    }
    return { shareId: share.shareId, files }
  }

  async function handle(request, response) {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const remote = request.socket.remoteAddress ?? 'unknown'

    if (url.pathname === '/relay/peer/hello') {
      return json(response, 200, {
        product: '@local/kyoki-workstation-relay',
        deviceId: engine.deviceId,
        version: appVersion ?? undefined,
        pairing: true,
      })
    }

    if (url.pathname === '/relay/peer/pair') {
      if (request.method !== 'POST') return json(response, 405, { error: 'method not allowed' })
      if (rateLimited(remote)) return json(response, 429, { error: 'too many pairing attempts' })
      let payload
      try {
        payload = JSON.parse((await readBody(request, 64 * 1024)).toString('utf8'))
      } catch {
        return json(response, 400, { error: 'invalid payload' })
      }
      const window = claimPairingCode(payload?.code)
      if (!window) return json(response, 401, { error: 'that pairing code is not valid' })

      const verdict = judgeFingerprint({
        required: config?.verifySameAccount === true,
        expected: window.expectedFingerprint,
        received: typeof payload?.fingerprint === 'string' ? payload.fingerprint : null,
      })
      if (config?.verifySameAccount === true && !verdict.allowed) {
        return json(response, 403, { ok: false, error: `pairing refused: ${verdict.reason}`, sameAccount: false })
      }

      // The claiming device receives its own token; only the digest is kept, so a
      // later read of the profile cannot recover it.
      const token = crypto.randomBytes(32).toString('base64url')
      const peers = store.readPeers()
      const requestedPeerId = typeof payload?.peerId === 'string' ? payload.peerId.trim() : ''
      if (requestedPeerId !== '' && !isSafeId(requestedPeerId)) {
        return json(response, 400, { ok: false, error: 'pairing refused: invalid peerId' })
      }
      const peerId = requestedPeerId !== '' ? requestedPeerId : crypto.randomUUID()
      peers.peers = (peers.peers ?? []).filter((peer) => peer.peerId !== peerId)
      peers.peers.push({
        peerId,
        kind: 'lan',
        label: String(payload?.label ?? 'paired device'),
        url: String(payload?.url ?? ''),
        tokenDigest: tokenDigest(token),
        enabled: true,
        pairedAt: Date.now(),
      })
      store.writePeers(peers)
      return json(response, 201, {
        ok: true,
        peerId,
        token,
        deviceId: engine.deviceId,
        warning: verdict.allowed ? null : verdict.reason,
        sameAccount: verdict.matched,
      })
    }

    const peer = authenticate(request)
    if (!peer) return json(response, 401, { error: 'a paired device token is required' })

    // Session bundles: any authenticated (paired) device may exchange the
    // archive's explicitly exported sessions. DSH's own storage is never
    // touched here; imports land in the plugin's read-only archive.
    if (url.pathname.startsWith('/relay/peer/session/')) {
      const archiveRoot = path.join(store.root, 'session-archive')
      if (url.pathname === '/relay/peer/session/list') {
        if (request.method !== 'GET') return json(response, 405, { error: 'method not allowed' })
        const units = await listArchived(archiveRoot)
        return json(response, 200, { units })
      }
      if (url.pathname === '/relay/peer/session/bundle') {
        if (request.method !== 'GET') return json(response, 405, { error: 'method not allowed' })
        const rootId = url.searchParams.get('root') ?? ''
        let bundle
        try {
          bundle = await readArchived(archiveRoot, rootId)
        } catch {
          return json(response, 404, { error: 'no such archived session unit' })
        }
        const attachments = []
        let total = 0
        for (const [attachmentId, entry] of bundle.attachmentsData ?? []) {
          const buffer = entry.buffer ?? await fs.promises.readFile(entry.path)
          total += buffer.length
          if (total > 32 * 1024 * 1024) return json(response, 413, { error: 'session bundle attachments exceed the 32 MiB transfer cap' })
          attachments.push({ attachmentId, data: buffer.toString('base64') })
        }
        return json(response, 200, {
          manifest: bundle.manifest,
          sessions: bundle.sessions.map((session) => ({ sessionId: session.sessionId, events: session.events })),
          attachments,
        })
      }
      if (url.pathname === '/relay/peer/session/import') {
        if (request.method !== 'POST') return json(response, 405, { error: 'method not allowed' })
        let payload
        try {
          payload = JSON.parse((await readBody(request, 48 * 1024 * 1024)).toString('utf8'))
        } catch {
          return json(response, 400, { error: 'invalid bundle payload' })
        }
        try {
          const attachmentsData = new Map()
          for (const entry of payload.attachments ?? []) {
            attachmentsData.set(entry.attachmentId, { buffer: Buffer.from(entry.data, 'base64') })
          }
          const result = await importBundle(archiveRoot, { manifest: payload.manifest, sessions: payload.sessions, attachmentsData }, { deviceId: engine.deviceId })
          if (typeof onBackgroundImport === 'function' && payload && payload.syncProtocol) {
            try {
              const extra = await onBackgroundImport({ peer, payload, result })
              return json(response, 200, { ...result, ...(extra && typeof extra === 'object' ? extra : {}) })
            } catch (hookError) {
              return json(response, 200, { ...result, autoMaterialized: false, autoError: String(hookError?.message ?? hookError) })
            }
          }
          return json(response, 200, result)
        } catch (error) {
          return json(response, 400, { error: String(error?.message ?? error), code: error?.code ?? null })
        }
      }
      return json(response, 404, { error: 'unknown session route' })
    }

    // Workspace and partition metadata is device-scoped, not share-scoped: it
    // describes the whole inventory and carries no path, so it is answered
    // before a share is resolved.
    if (url.pathname === '/relay/peer/meta') {
      if (request.method !== 'GET') return json(response, 405, { error: 'method not allowed' })
      const allShares = store.readShares().shares
      const shareList = allShares
      const base = publishedMeta({
        deviceId: engine.deviceId,
        partitions: { groups: [], members: {} },
        shares: shareList,
      })
      // Grouping is published as a v2 fragment to any paired device: members
      // keyed by share id plus cleared tombstones. Local workspace memberships
      // and paths never cross the wire.
      let doc = store.readPartitions()
      if (!isV2(doc)) doc = migrateDoc(doc, { deviceId: engine.deviceId, shares: allShares })
      const published = publishDoc(doc, allShares.map((share) => share.shareId))
      return json(response, 200, {
        ...base,
        partitions: { version: 2, deviceId: published.deviceId, lamport: published.lamport, groups: published.groups, members: published.members },
        ...(typeof getWorkspaceOffers === 'function' ? { workspaceOffers: await getWorkspaceOffers() } : {}),
      })
    }

    const shareId = url.searchParams.get('share') ?? ''
    const share = shareFor(peer, shareId)
    if (!share) return json(response, 404, { error: 'no such share on this device' })

    if (url.pathname === '/relay/peer/manifest') {
      if (request.method !== 'GET') return json(response, 405, { error: 'method not allowed' })
      return json(response, 200, await manifestFor(share))
    }

    if (url.pathname === '/relay/peer/file') {
      const rel = url.searchParams.get('rel') ?? ''
      let target
      try {
        target = resolveInside(share.rootPath, rel)
      } catch (error) {
        return json(response, 400, { error: String(error?.message ?? error) })
      }

      if (request.method === 'GET') {
        let stat
        try {
          stat = await fs.promises.stat(target)
        } catch {
          return json(response, 404, { error: 'no such file' })
        }
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': stat.size,
          'last-modified': new Date(stat.mtimeMs).toUTCString(),
        })
        return pipeline(fs.createReadStream(target, { highWaterMark: 1024 * 1024 }), response)
      }

      if (request.method === 'PUT') {
        const declaredSize = Number(request.headers['content-length'] ?? 0)
        if (declaredSize > MAX_BODY_BYTES) return json(response, 413, { error: 'request body too large' })
        const mtime = Number(request.headers['x-kwr-mtime'] ?? 0)
        const expectedHash = String(request.headers['x-kwr-hash'] ?? '').trim() || undefined
        let result
        try {
          result = await readStreamToPart(limitedBody(request), target, {
            mtime,
            expectedHash,
            expectedSize: declaredSize > 0 ? declaredSize : undefined,
          })
        } catch (error) {
          if (/too large/.test(String(error?.message ?? error))) {
            return json(response, 413, { error: String(error?.message ?? error) })
          }
          throw error
        }
        // The receiving side records the arrival so its own scan agrees with it.
        await engine.scanShare(share)
        return json(response, 200, { ok: true, size: result.size, hash: result.hash })
      }

      if (request.method === 'DELETE') {
        try {
          fs.rmSync(target, { force: true })
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        await engine.scanShare(share)
        return json(response, 200, { ok: true })
      }

      return json(response, 405, { error: 'method not allowed' })
    }

    return json(response, 404, { error: 'unknown relay route' })
  }

  return {
    /** Start listening; a port already in use is an error the page shows. */
    async start({ host, port, tls = null }) {
      if (server) return { host, port }
      const handler = (request, response) => {
        handle(request, response).catch((error) => {
          logger.warn?.(`kyoki-workstation-relay: ${error?.message ?? error}`)
          try {
            json(response, 500, { error: 'internal error' })
          } catch {
            // Headers already sent.
          }
        })
      }
      server = tls && tls.certPath && tls.keyPath
        ? https.createServer({ cert: fs.readFileSync(tls.certPath), key: fs.readFileSync(tls.keyPath) }, handler)
        : http.createServer(handler)

      try {
        await new Promise((resolve, reject) => {
          const candidate = server
          const onError = (error) => { try { candidate.close() } catch { /* not bound */ } reject(error) }
          candidate.once('error', onError)
          candidate.listen(port, host, () => {
            candidate.removeListener('error', onError)
            resolve()
          })
        })
      } catch (error) {
        try { server?.close() } catch { /* noop */ }
        server = null
        throw error
      }
      const address = server.address()
      return {
        host: typeof address === 'object' && address ? address.address : host,
        port: typeof address === 'object' && address ? address.port : port,
        tls: Boolean(tls && tls.certPath),
      }
    },

    async stop() {
      if (!server) return
      const closing = server
      server = null
      await new Promise((resolve) => closing.close(() => resolve()))
    },

    get listening() {
      return Boolean(server)
    },
  }
}
