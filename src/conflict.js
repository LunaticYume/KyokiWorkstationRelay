/**
 * Conflict resolution: the plugin's own engine, with no git semantics anywhere.
 *
 * Three policies cover the real cases:
 *   keep-both    — local keeps its name; the peer's version lands beside it
 *   latest-mtime — the newer write keeps the name; the loser still survives
 *   ask          — the pair is parked in the conflict inbox for one decision
 *
 * No policy deletes content, and a delete racing a modification is not a
 * conflict here at all (the planner turns it into a restoration).
 */

export const POLICIES = ['keep-both', 'latest-mtime', 'ask']

/** Characters Windows refuses in a name, plus control characters. */
const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/g

/** Characters Windows refuses inside a single path segment, plus control characters. */
const SEGMENT_ILLEGAL = /[<>:"\\|?*\u0000-\u001f\u007f]/

/** Device names Windows reserves in every directory, with or without an extension. */
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** Case-insensitive, Unicode-normalised key used for path collision checks. */
export function foldPath(rel) {
  return String(rel).normalize('NFC').toLowerCase()
}

/**
 * Why a peer-supplied relative path cannot be materialised safely, or null.
 *
 * The check is per segment and covers what a case-insensitive, Unicode-
 * normalising Windows filesystem would fold together or refuse: empty/dot
 * segments, reserved device names (including `CON.txt`), trailing dots or
 * spaces, illegal/control characters, and two segments of the same path that
 * differ only by case or NFC/NFD normalisation.
 */
export function pathProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return 'empty path'
  if (rel.startsWith('/')) return 'absolute path'
  const segments = rel.split('/')
  const seen = new Set()
  for (const segment of segments) {
    if (segment === '') return 'empty path segment'
    if (segment === '.' || segment === '..') return `dot segment '${segment}'`
    if (SEGMENT_ILLEGAL.test(segment)) return `illegal character in '${segment}'`
    if (segment.endsWith('.') || segment.endsWith(' ')) return `trailing dot or space in '${segment}'`
    if (RESERVED_NAME.test(segment)) return `reserved device name '${segment}'`
    const key = foldPath(segment)
    if (seen.has(key)) return `segment collision in '${segment}'`
    seen.add(key)
  }
  return null
}

function stamp(now) {
  const d = new Date(now)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function safeLabel(label) {
  const cleaned = String(label ?? 'peer').replace(ILLEGAL, '_').replace(/\s+/g, '-').trim()
  return cleaned === '' ? 'peer' : cleaned.slice(0, 40)
}

/**
 * The name a losing version is preserved under.
 * `docs/report.pdf` → `docs/report (conflict-peer-20261213-1830).pdf`
 */
export function conflictName(rel, { deviceLabel = 'peer', now = Date.now() } = {}) {
  const lastSlash = rel.lastIndexOf('/')
  const dir = lastSlash === -1 ? '' : rel.slice(0, lastSlash + 1)
  const base = lastSlash === -1 ? rel : rel.slice(lastSlash + 1)
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  return `${dir}${stem} (conflict-${safeLabel(deviceLabel)}-${stamp(now)})${ext}`
}

/**
 * Decide one conflict.
 *
 * @returns `{ action: 'keep-both' | 'take-local' | 'take-remote' | 'ask',
 *   conflictName?, reason }` — a pure decision; applying it is the engine's job.
 */
export function resolve(operation, { policy = 'keep-both', deviceLabel = 'peer', now = Date.now() } = {}) {
  if (policy === 'ask') {
    return { action: 'ask', reason: 'policy is ask: waiting for a decision' }
  }

  if (policy === 'latest-mtime') {
    const localWins = (operation.localMtime ?? 0) >= (operation.remoteMtime ?? 0)
    return {
      action: localWins ? 'take-local' : 'take-remote',
      // The losing side is preserved under a conflict name rather than dropped.
      conflictName: conflictName(operation.rel, { deviceLabel, now }),
      reason: localWins ? 'local copy is newer' : 'remote copy is newer',
    }
  }

  // keep-both: the local file keeps its path, the peer's content is preserved.
  return {
    action: 'keep-both',
    conflictName: conflictName(operation.rel, { deviceLabel, now }),
    reason: 'keep both copies',
  }
}

/**
 * Names that collide on a case-insensitive or Unicode-normalising filesystem.
 *
 * Windows and macOS treat `Report.md`/`report.md` as one file, and macOS hands
 * back NFD while Windows stores NFC. A share that syncs such a pair would have
 * one silently overwrite the other, so the pair is reported instead.
 */
export function collisions(paths) {
  const byFold = new Map()
  for (const rel of paths) {
    const key = foldPath(rel)
    const bucket = byFold.get(key)
    if (bucket) bucket.push(rel)
    else byFold.set(key, [rel])
  }
  const found = []
  for (const bucket of byFold.values()) {
    if (bucket.length > 1) found.push({ key: foldPath(bucket[0]), paths: bucket })
  }
  return found
}

/** A human-readable summary of one inbox entry, shared by the UI and the tool. */
export function describe(operation, decision) {
  const label = decision?.conflictName ?? operation.rel
  return {
    rel: operation.rel,
    preserveAs: decision?.conflictName ?? null,
    action: decision?.action ?? 'ask',
    reason: decision?.reason ?? '',
    local: { hash: operation.localHash ?? null, size: operation.localSize ?? 0, mtime: operation.localMtime ?? 0 },
    remote: { hash: operation.remoteHash ?? null, size: operation.remoteSize ?? 0, mtime: operation.remoteMtime ?? 0 },
    label,
  }
}
