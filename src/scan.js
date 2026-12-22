import fs from 'node:fs'
import path from 'node:path'

/**
 * Directory scanning for one share.
 *
 * A scan is deliberately cheap: it walks the tree, applies the share's own
 * exclusions plus the always-on defaults, and records only `mtime` and `size`.
 * Content hashes are computed later, and only for entries whose stat differs
 * from the stored index, so an idle share costs one `readdir`/`stat` pass.
 */

/** Never synced unless the share opts back in: they are either huge, secret, or corruptible. */
export const DEFAULT_EXCLUDES = [
  '.git',
  'node_modules',
  '.env',
  '.env.local',
  '.env.production',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '.kwr-part',
]

/** Windows refuses paths at or beyond this length without long-path opt-in. */
const MAX_RELATIVE_LENGTH = 240

export function toPosix(relative) {
  return relative.split(path.sep).join('/')
}

/** Build the matcher once per scan instead of testing patterns per entry. */
export function createExcluder({ excludes = [], includeGit = false } = {}) {
  const set = new Set(DEFAULT_EXCLUDES)
  if (includeGit) {
    set.delete('.git')
  }
  for (const extra of excludes) {
    if (typeof extra === 'string' && extra.trim() !== '') set.add(extra.trim())
  }
  return (relativePosix, isDirectory) => {
    if (relativePosix === '') return false
    const segments = relativePosix.split('/')
    for (const segment of segments) {
      if (set.has(segment)) return true
    }
    // `.env.*` variants share the secret-file risk of `.env` itself, except the
    // checked-in examples, which are documentation rather than credentials.
    const base = segments[segments.length - 1]
    if (!isDirectory && /^\.env(\..+)?$/.test(base) && !/\.(example|sample|template|dist)$/i.test(base)) return true
    // An in-flight transfer file is never a source of truth.
    if (!isDirectory && base.endsWith('.kwr-part')) return true
    return false
  }
}

/**
 * Walk one share root.
 *
 * @returns `{ entries, skipped, truncated, rootMissing, complete }` where
 *   `entries` maps a posix relative path to `{ size, mtime }`. `skipped` records
 *   why an entry was left out so the UI can explain a partial sync instead of
 *   silently dropping. `complete` is false whenever the walk could not account
 *   for the whole tree (unreadable directory, failed stat, truncation, a skipped
 *   special file, or an over-long path); the engine must then withhold removals.
 *   Excluded entries and symlinks are deliberate omissions, not incompleteness.
 */
export function scanTree(root, options = {}) {
  const {
    excludes = [],
    includeGit = false,
    isRuleSyncable = () => true,
    maxEntries = 200000,
    followSymlinks = false,
  } = options

  const isExcluded = createExcluder({ excludes, includeGit })
  const entries = {}
  const skipped = []
  let truncated = false

  let rootStat
  try {
    rootStat = fs.statSync(root)
  } catch {
    return { entries, skipped, truncated, rootMissing: true, complete: false }
  }
  if (!rootStat.isDirectory()) {
    return { entries, skipped: [{ path: '', reason: 'not-a-directory' }], truncated, rootMissing: false, complete: false }
  }

  const stack = ['']
  let complete = true
  while (stack.length > 0) {
    const relDir = stack.pop()
    const absDir = relDir === '' ? root : path.join(root, relDir)
    let listing
    try {
      listing = fs.readdirSync(absDir, { withFileTypes: true })
    } catch (error) {
      complete = false
      skipped.push({ path: relDir, reason: 'unreadable', detail: String(error?.code ?? error) })
      continue
    }

    for (const dirent of listing) {
      if (Object.keys(entries).length >= maxEntries) {
        truncated = true
        complete = false
        break
      }
      const rel = relDir === '' ? dirent.name : `${relDir}/${dirent.name}`
      const relPosix = toPosix(rel)
      if (relPosix.length > MAX_RELATIVE_LENGTH) {
        complete = false
        skipped.push({ path: relPosix, reason: 'path-too-long' })
        continue
      }
      if (dirent.isSymbolicLink() && !followSymlinks) {
        skipped.push({ path: relPosix, reason: 'symlink' })
        continue
      }
      if (isExcluded(relPosix, dirent.isDirectory())) continue
      if (!isRuleSyncable(relPosix)) continue

      if (dirent.isDirectory()) {
        stack.push(rel)
        continue
      }
      if (!dirent.isFile()) {
        complete = false
        skipped.push({ path: relPosix, reason: 'not-a-regular-file' })
        continue
      }

      try {
        const stat = fs.statSync(path.join(root, rel))
        entries[relPosix] = { size: stat.size, mtime: stat.mtimeMs }
      } catch (error) {
        // A file locked by another process (common on Windows) is retried on the
        // next scan instead of failing the whole pass.
        complete = false
        skipped.push({ path: relPosix, reason: 'stat-failed', detail: String(error?.code ?? error) })
      }
    }
    if (truncated) break
  }

  return { entries, skipped, truncated, rootMissing: false, complete: complete && !truncated }
}

/**
 * Narrow a full scan to the entries whose stat changed since the index.
 * Unchanged entries keep their stored hash, so hashing cost is proportional to
 * actual edits rather than to the size of the share.
 */
export function candidatesFor(scan, index = {}) {
  const candidates = []
  for (const [rel, stat] of Object.entries(scan.entries)) {
    const known = index[rel]
    if (known && !known.deleted && known.size === stat.size && known.mtime === stat.mtime) continue
    candidates.push(rel)
  }
  const removed = []
  for (const rel of Object.keys(index)) {
    const known = index[rel]
    if (known?.deleted) continue
    if (!(rel in scan.entries)) removed.push(rel)
  }
  return { candidates, removed }
}
