import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { createMirror, MIRROR_DIR, MIRROR_FILE } from './local-path.js'
import { resolveInside } from '../transfer.js'

/**
 * WebDAV endpoint for a NAS or a docker volume.
 *
 * It is a dumb endpoint: the server keeps no index of ours, so this module keeps
 * a local mirror of the hashes it last committed. A PROPFIND stat that disagrees
 * with the mirror marks the entry unknown, which forces one read to re-derive it.
 */

const TIMEOUT_MS = 30_000

function baseUrl(peer) {
  const url = String(peer.url ?? '').trim()
  if (url === '') throw new Error('webdav endpoint: url is required')
  return url.replace(/\/+$/, '')
}

function authHeaders(peer) {
  const headers = {}
  if (peer.username || peer.password) {
    headers.authorization = 'Basic ' + Buffer.from(`${peer.username ?? ''}:${peer.password ?? ''}`).toString('base64')
  }
  return headers
}

function joinUrl(base, rel) {
  const encoded = rel.split('/').map(encodeURIComponent).join('/')
  return encoded === '' ? base : `${base}/${encoded}`
}

/** Minimal PROPFIND response reader: one href and a few properties per entry. */
export function parsePropfind(xml) {
  const entries = []
  const responsePattern = /<d?:?response\b[\s\S]*?<\/d?:?response>/gi
  const blocks = String(xml).match(responsePattern) ?? []
  for (const block of blocks) {
    const href = /<d?:?href>([\s\S]*?)<\/d?:?href>/i.exec(block)?.[1]
    if (!href) continue
    const size = /<d?:?getcontentlength>(\d+)<\/d?:?getcontentlength>/i.exec(block)?.[1]
    const modified = /<d?:?getlastmodified>([\s\S]*?)<\/d?:?getlastmodified>/i.exec(block)?.[1]
    const etag = /<d?:?getetag>([\s\S]*?)<\/d?:?getetag>/i.exec(block)?.[1]
    const isCollection = /<d?:?resourcetype[^>]*>\s*<d?:?collection/i.test(block)
    entries.push({
      href: decodeURIComponent(href.trim()),
      size: size === undefined ? null : Number(size),
      modified: modified ? Date.parse(modified.trim()) : null,
      etag: etag ? etag.trim().replace(/"/g, '') : null,
      isCollection,
    })
  }
  return entries
}

export function webdavEndpoint(peer, { mirrorDir = null } = {}) {
  // encodeURIComponent plus a non-empty prefix keeps every peer id inside the
  // plugin-owned temporary directory, including '.' and '..'.
  const defaultMirrorDir = path.join(
    os.tmpdir(),
    MIRROR_DIR,
    'webdav',
    `peer-${encodeURIComponent(String(peer.peerId ?? 'unknown'))}`,
  )
  const mirror = createMirror(path.join(mirrorDir || defaultMirrorDir, MIRROR_FILE))
  const root = baseUrl(peer)

  function selfPath(absoluteUrl) {
    let relative = absoluteUrl
    try {
      const parsed = new URL(absoluteUrl)
      relative = parsed.pathname
    } catch {
      // Already a path.
    }
    const basePath = new URL(root).pathname.replace(/\/+$/, '')
    if (relative.startsWith(basePath)) relative = relative.slice(basePath.length)
    return relative.replace(/^\/+/, '').replace(/\/+$/, '')
  }

  async function propfind(url) {
    const response = await fetch(url, {
      method: 'PROPFIND',
      headers: { ...authHeaders(peer), depth: '1', 'content-type': 'application/xml' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getlastmodified/><d:getetag/><d:resourcetype/></d:prop></d:propfind>',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`webdav PROPFIND ${url}: HTTP ${response.status}`)
    return response.text()
  }

  async function walk() {
    const out = new Map()
    let complete = true
    const errors = []
    const queue = [root]
    const seen = new Set()
    while (queue.length > 0) {
      const directory = queue.shift()
      if (seen.has(directory)) continue
      seen.add(directory)
      let xml
      try {
        xml = await propfind(directory)
      } catch (error) {
        // A failed PROPFIND means the walk no longer knows what exists under
        // this directory; callers must not read the missing entries as deletes.
        complete = false
        errors.push(`${directory}: ${error?.message ?? error}`)
        continue
      }
      for (const entry of parsePropfind(xml)) {
        const rel = selfPath(entry.href)
        if (rel === '') continue
        if (rel === MIRROR_DIR || rel.startsWith(MIRROR_DIR + '/')) continue
        if (rel.split('/').some((segment) => segment === '.git' || segment === 'node_modules')) continue
        if (isTempName(rel)) continue
        if (entry.isCollection) {
          queue.push(joinUrl(root, rel))
          continue
        }
        const known = mirror.get(rel)
        const comparable = known
          && known.size === entry.size
          && (entry.etag ? known.etag === entry.etag : Math.abs((known.mtime ?? 0) - (entry.modified ?? 0)) < 1)
        out.set(rel, {
          hash: comparable ? known.hash : null,
          size: entry.size ?? 0,
          mtime: entry.modified ?? 0,
          etag: entry.etag,
        })
      }
    }
    out.complete = complete
    out.errors = errors
    return out
  }

  function isTempName(rel) {
    const base = rel.slice(rel.lastIndexOf('/') + 1)
    return base.startsWith('.') && base.includes('.kwr-tmp-')
  }

  function tempRelFor(rel) {
    const dir = path.posix.dirname(rel)
    const base = path.posix.basename(rel)
    const tempName = `.${base}.kwr-tmp-${crypto.randomBytes(6).toString('hex')}`
    return dir === '.' || dir === '' ? tempName : `${dir}/${tempName}`
  }

  async function removeTemp(tmpRel) {
    try {
      await fetch(joinUrl(root, tmpRel), {
        method: 'DELETE',
        headers: authHeaders(peer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      // Best effort: the upload failed, keep the original error actionable.
    }
  }

  /**
   * PUT to a same-directory temporary name, then MOVE over the target.
   * A server without atomic MOVE is refused rather than silently overwriting
   * the existing file in place.
   */
  async function atomicPut(rel, body, meta, storedSize) {
    await ensureCollection(path.posix.dirname(rel))
    const tmpRel = tempRelFor(rel)
    let put
    try {
      put = await fetch(joinUrl(root, tmpRel), {
        method: 'PUT',
        headers: {
          ...authHeaders(peer),
          'content-type': 'application/octet-stream',
          ...(Number.isFinite(meta.size) ? { 'content-length': String(meta.size) } : {}),
        },
        body,
        ...(typeof body?.pipe === 'function' ? { duplex: 'half' } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      await removeTemp(tmpRel)
      throw error
    }
    if (!put.ok) {
      await removeTemp(tmpRel)
      throw new Error(`webdav PUT ${rel}: HTTP ${put.status}`)
    }

    let move
    try {
      move = await fetch(joinUrl(root, tmpRel), {
        method: 'MOVE',
        headers: {
          ...authHeaders(peer),
          Destination: joinUrl(root, rel),
          Overwrite: 'T',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      await removeTemp(tmpRel)
      throw error
    }
    if (!move.ok) {
      await removeTemp(tmpRel)
      if (move.status === 405 || move.status === 501) {
        throw new Error(`webdav MOVE ${rel}: HTTP ${move.status} (server does not support atomic MOVE; refusing a non-atomic overwrite)`)
      }
      throw new Error(`webdav MOVE ${rel}: HTTP ${move.status}`)
    }
    mirror.set(rel, {
      hash: meta.hash ?? null,
      size: storedSize ?? meta.size ?? null,
      mtime: meta.mtime ?? Date.now(),
    })
    mirror.save()
  }

  return {
    id: peer.peerId,
    kind: 'webdav',
    label: peer.label ?? peer.peerId,

    async list() {
      return walk()
    },

    async readFile(rel) {
      const response = await fetch(joinUrl(root, rel), {
        headers: authHeaders(peer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`webdav GET ${rel}: HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    },

    async readFileStream(rel) {
      const response = await fetch(joinUrl(root, rel), {
        headers: authHeaders(peer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`webdav GET ${rel}: HTTP ${response.status}`)
      if (!response.body) throw new Error(`webdav GET ${rel}: empty response body`)
      return Readable.fromWeb(response.body)
    },

    async writeFileStream(rel, readable, meta = {}) {
      await atomicPut(rel, readable, meta, Number.isFinite(meta.size) ? meta.size : null)
    },

    async writeFile(rel, buffer, meta = {}) {
      await atomicPut(rel, buffer, meta, buffer.length)
    },

    async deleteFile(rel) {
      const response = await fetch(joinUrl(root, rel), {
        method: 'DELETE',
        headers: authHeaders(peer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok && response.status !== 404) throw new Error(`webdav DELETE ${rel}: HTTP ${response.status}`)
      mirror.remove(rel)
      mirror.save()
    },

    remember(rel, entry) {
      mirror.set(rel, entry)
      mirror.save()
    },
  }

  async function ensureCollection(relative) {
    if (relative === '.' || relative === '') return
    const segments = relative.split('/').filter(Boolean)
    let current = ''
    for (const segment of segments) {
      current = current === '' ? segment : `${current}/${segment}`
      const response = await fetch(joinUrl(root, current), {
        method: 'MKCOL',
        headers: authHeaders(peer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      // 405 means it already exists, which is the desired state.
      if (!response.ok && response.status !== 405) {
        throw new Error(`webdav MKCOL ${current}: HTTP ${response.status}`)
      }
    }
  }
}
