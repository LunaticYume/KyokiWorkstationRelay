import fs from 'node:fs'
import path from 'node:path'

/**
 * Per-share sync index.
 *
 * Layout on disk: `<storage>/shares/<shareId>/index.json`
 *   {
 *     shareId, deviceId, stateVersion,
 *     files: { [rel]: { hash, size, mtime, ver: { d, c }, deleted?, at } },
 *     baselines: { [peerId]: { [rel]: { hash, ver } } },
 *     peers: { [peerId]: { lastSyncAt, lastError } }
 *   }
 *
 * `files` is what this device believes is true locally; `baselines` is the last
 * common state agreed with each peer. Version vectors — not modification times
 * — decide who changed what, so clock skew between machines cannot invent or
 * hide a conflict.
 */

export const STATE_VERSION = 1
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000

export function emptyIndex(shareId, deviceId) {
  return {
    shareId,
    deviceId,
    stateVersion: STATE_VERSION,
    files: {},
    baselines: {},
    peers: {},
  }
}

export function readIndex(dir, shareId, deviceId) {
  const file = path.join(dir, 'index.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && parsed.stateVersion === STATE_VERSION && parsed.files) {
      return { ...emptyIndex(shareId, deviceId), ...parsed, shareId, deviceId }
    }
  } catch {
    // Missing or stale-shaped documents rebuild from scratch; a scan pass
    // regenerates the local side and empty baselines make the next exchange a
    // full comparison, which is safe (never worse than a fresh pairing).
  }
  return emptyIndex(shareId, deviceId)
}

export function writeIndex(dir, index) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'index.json')
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(index))
  fs.renameSync(tmp, file)
}

export function bumpVersion(index, previous) {
  const d = index.deviceId
  const c = previous && previous.d === d ? previous.c + 1 : 1
  return { d, c }
}

/** Record a locally observed change (present file). */
export function recordLocal(index, rel, { hash, size, mtime }) {
  const previous = index.files[rel]
  if (previous && !previous.deleted && previous.hash === hash) {
    index.files[rel] = { ...previous, size, mtime, at: Date.now() }
    return index.files[rel]
  }
  index.files[rel] = { hash, size, mtime, ver: bumpVersion(index, previous?.ver), at: Date.now() }
  return index.files[rel]
}

/** Record a local deletion as a tombstone, which keeps it from being resurrected. */
export function recordLocalDelete(index, rel) {
  const previous = index.files[rel]
  index.files[rel] = {
    hash: null,
    size: 0,
    mtime: previous?.mtime ?? 0,
    ver: bumpVersion(index, previous?.ver),
    deleted: true,
    at: Date.now(),
  }
  return index.files[rel]
}

/** Record a change that arrived from a peer, adopting the peer's version marker. */
export function recordRemote(index, rel, { hash, size, mtime, ver }) {
  index.files[rel] = {
    hash,
    size,
    mtime,
    ver: ver && typeof ver.d === 'string' ? ver : bumpVersion(index, index.files[rel]?.ver),
    at: Date.now(),
  }
  return index.files[rel]
}

export function recordRemoteDelete(index, rel, { ver } = {}) {
  index.files[rel] = {
    hash: null,
    size: 0,
    mtime: index.files[rel]?.mtime ?? 0,
    ver: ver && typeof ver.d === 'string' ? ver : bumpVersion(index, index.files[rel]?.ver),
    deleted: true,
    at: Date.now(),
  }
  return index.files[rel]
}

/** The baseline for one peer, as a plain `{ rel: { hash, ver } }` map. */
export function baselineOf(index, peerId) {
  return index.baselines[peerId] ?? {}
}

/** Adopt a new agreed baseline after one successful exchange with a peer. */
export function setBaseline(index, peerId, files) {
  const next = {}
  for (const [rel, entry] of Object.entries(files ?? {})) {
    next[rel] = { hash: entry.hash ?? null, ver: entry.ver ?? null }
  }
  index.baselines[peerId] = next
  index.peers[peerId] = { ...(index.peers[peerId] ?? {}), lastSyncAt: Date.now(), lastError: null }
  return index
}

export function recordPeerError(index, peerId, message) {
  index.peers[peerId] = { ...(index.peers[peerId] ?? {}), lastError: String(message) }
  return index
}

/** Drop tombstones older than the TTL; their peers have long since agreed. */
export function sweepTombstones(index, now = Date.now()) {
  let removed = 0
  for (const [rel, entry] of Object.entries(index.files)) {
    if (entry?.deleted && now - (entry.at ?? 0) > TOMBSTONE_TTL_MS) {
      delete index.files[rel]
      removed += 1
    }
  }
  for (const baseline of Object.values(index.baselines)) {
    for (const [rel, entry] of Object.entries(baseline)) {
      if (entry?.hash === null && !(rel in index.files)) delete baseline[rel]
    }
  }
  return { index, removed }
}

/** The manifest this device offers to a peer: present files only, with hashes. */
export function manifestOf(index) {
  const manifest = {}
  for (const [rel, entry] of Object.entries(index.files)) {
    if (entry?.deleted || typeof entry.hash !== 'string') continue
    manifest[rel] = { hash: entry.hash, size: entry.size ?? 0, mtime: entry.mtime ?? 0, ver: entry.ver ?? null }
  }
  return manifest
}
