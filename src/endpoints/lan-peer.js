import { Readable } from 'node:stream'

/**
 * LAN peer endpoint: the same plugin on another machine.
 *
 * The peer is a real node — it has its own index — so this endpoint asks for a
 * manifest with hashes instead of walking and guessing. Transport is HTTPS with
 * a paired device token; `/relay/peer/*` routes are served by `server.js`.
 */

const REQUEST_TIMEOUT_MS = 30_000
const TRANSFER_TIMEOUT_MS = 10 * 60_000

function baseUrl(peer) {
  const url = String(peer.url ?? '').trim()
  if (url === '') throw new Error('lan endpoint: url is required')
  return url.replace(/\/+$/, '')
}

function headers(peer) {
  return {
    authorization: `Bearer ${String(peer.token ?? '')}`,
    accept: 'application/json',
  }
}

async function fetchJson(peer, pathname, init = {}) {
  const response = await fetch(baseUrl(peer) + pathname, {
    ...init,
    headers: { ...headers(peer), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`lan endpoint ${pathname}: HTTP ${response.status}`)
  }
  return response.json()
}

export function lanEndpoint(peer) {
  const shareId = peer.shareId ?? peer.peerShareId ?? ''

  return {
    id: peer.peerId,
    kind: 'lan',
    label: peer.label ?? peer.peerId,
    peerId: peer.peerId,

    async list() {
      const payload = await fetchJson(peer, `/relay/peer/manifest?share=${encodeURIComponent(shareId)}`)
      const map = new Map()
      for (const [rel, entry] of Object.entries(payload.files ?? {})) {
        map.set(rel, { hash: entry.hash ?? null, size: entry.size ?? 0, mtime: entry.mtime ?? 0 })
      }
      // The peer publishes its own index manifest; a returned manifest is a
      // complete statement of what that peer holds.
      map.complete = true
      return map
    },

    async readFile(rel) {
      const response = await fetch(
        baseUrl(peer) + `/relay/peer/file?share=${encodeURIComponent(shareId)}&rel=${encodeURIComponent(rel)}`,
        { headers: headers(peer), signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) },
      )
      if (!response.ok) throw new Error(`lan endpoint read ${rel}: HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    },

    async readFileStream(rel) {
      const response = await fetch(
        baseUrl(peer) + `/relay/peer/file?share=${encodeURIComponent(shareId)}&rel=${encodeURIComponent(rel)}`,
        { headers: headers(peer), signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) },
      )
      if (!response.ok) throw new Error(`lan endpoint read ${rel}: HTTP ${response.status}`)
      if (!response.body) throw new Error(`lan endpoint read ${rel}: empty response body`)
      return Readable.fromWeb(response.body)
    },

    async writeFileStream(rel, readable, meta = {}) {
      const response = await fetch(
        baseUrl(peer) + `/relay/peer/file?share=${encodeURIComponent(shareId)}&rel=${encodeURIComponent(rel)}`,
        {
          method: 'PUT',
          headers: {
            ...headers(peer),
            'content-type': 'application/octet-stream',
            'x-kwr-hash': String(meta.hash ?? ''),
            'x-kwr-mtime': String(meta.mtime ?? 0),
            ...(Number.isFinite(meta.size) ? { 'content-length': String(meta.size) } : {}),
          },
          body: readable,
          duplex: 'half',
          signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
        },
      )
      if (!response.ok) throw new Error(`lan endpoint write ${rel}: HTTP ${response.status}`)
    },

    async writeFile(rel, buffer, meta = {}) {
      const response = await fetch(
        baseUrl(peer) + `/relay/peer/file?share=${encodeURIComponent(shareId)}&rel=${encodeURIComponent(rel)}`,
        {
          method: 'PUT',
          headers: {
            ...headers(peer),
            'content-type': 'application/octet-stream',
            'x-kwr-hash': String(meta.hash ?? ''),
            'x-kwr-mtime': String(meta.mtime ?? 0),
          },
          body: buffer,
          signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
        },
      )
      if (!response.ok) throw new Error(`lan endpoint write ${rel}: HTTP ${response.status}`)
    },

    async deleteFile(rel) {
      const response = await fetch(
        baseUrl(peer) + `/relay/peer/file?share=${encodeURIComponent(shareId)}&rel=${encodeURIComponent(rel)}`,
        { method: 'DELETE', headers: headers(peer), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      )
      if (!response.ok && response.status !== 404) {
        throw new Error(`lan endpoint delete ${rel}: HTTP ${response.status}`)
      }
    },

    /** Workspace/partition metadata the peer publishes (never paths). */
    async readMetadata() {
      return fetchJson(peer, '/relay/peer/meta')
    },

    /** Pairing and health, used by the page rather than by a sync pass. */
    async probe() {
      return fetchJson(peer, '/relay/peer/hello')
    },
  }
}
