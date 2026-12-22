import fs from 'node:fs'
import path from 'node:path'

/**
 * Durable outbound queue.
 *
 * One JSONL file per plugin, appended on every mutation and periodically
 * compacted. A crash therefore loses at most the last append, and a queue that
 * outlived the process resumes with the same backoff state instead of replaying
 * everything at once. Instances reload before each operation so independent
 * engine users in one process cannot overwrite each other's newer entries.
 *
 * Entry shape:
 *   { id, shareId, peerId, op, rel, size, mtime, ver, attempts, notBefore, lastError }
 */

const REWRITE_THRESHOLD = 200
const SETTLED = '__kwrSettled'

export function createQueue(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const entries = new Map()
  let appendedSinceRewrite = 0

  function load() {
    let raw = ''
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      entries.clear()
      appendedSinceRewrite = 0
      return
    }
    entries.clear()
    let records = 0
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      try {
        const entry = JSON.parse(line)
        if (!entry || typeof entry.id !== 'string') continue
        records += 1
        if (entry[SETTLED]) entries.delete(entry.id)
        else entries.set(entry.id, entry)
      } catch {
        // A torn last line from a crash is dropped; its operation is rebuilt by
        // the next scan, which is cheaper than a repair pass.
      }
    }
    appendedSinceRewrite = records
  }

  function append(entry) {
    fs.appendFileSync(file, JSON.stringify(entry) + '\n')
    appendedSinceRewrite += 1
  }

  function rewrite() {
    const tmp = `${file}.${process.pid}.tmp`
    const body = [...entries.values()].map((entry) => JSON.stringify(entry)).join('\n')
    try {
      fs.writeFileSync(tmp, body === '' ? '' : body + '\n')
      fs.renameSync(tmp, file)
      appendedSinceRewrite = 0
    } finally {
      fs.rmSync(tmp, { force: true })
    }
  }

  function maybeRewrite() {
    if (appendedSinceRewrite < REWRITE_THRESHOLD) return
    try {
      // Pick up appends from another instance before compacting the log.
      load()
      rewrite()
    } catch {
      // The append that triggered compaction is already durable. Defer
      // compaction rather than report that the queue operation itself failed.
    }
  }

  load()

  return {
    /** Add one operation, or refresh the existing entry for the same key. */
    enqueue(entry) {
      if (!entry || typeof entry.id !== 'string') throw new TypeError('queue entry: string id is required')
      load()
      const key = entry.id
      const existing = entries.get(key)
      const next = existing
        ? { ...existing, ...entry, attempts: existing.attempts, notBefore: existing.notBefore, lastError: existing.lastError }
        : { ...entry, attempts: 0, notBefore: 0, lastError: null }
      append(next)
      entries.set(key, next)
      maybeRewrite()
      return next
    },

    /** Entries whose backoff has elapsed, oldest first. */
    ready(now = Date.now(), limit = 50) {
      load()
      return [...entries.values()]
        .filter((entry) => (entry.notBefore ?? 0) <= now)
        .sort((a, b) => (a.notBefore ?? 0) - (b.notBefore ?? 0))
        .slice(0, limit)
    },

    all() {
      load()
      return [...entries.values()]
    },

    size() {
      load()
      return entries.size
    },

    /** Mark one attempt failed; the delay grows exponentially and is capped. */
    fail(id, error, { baseDelayMs = 2000, maxDelayMs = 5 * 60 * 1000, now = Date.now() } = {}) {
      load()
      const entry = entries.get(id)
      if (!entry) return null
      const attempts = (entry.attempts ?? 0) + 1
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(attempts - 1, 10))
      const next = { ...entry, attempts, notBefore: now + delay, lastError: String(error).slice(0, 500) }
      append(next)
      entries.set(id, next)
      maybeRewrite()
      return next
    },

    /** Remove a settled entry. */
    settle(id) {
      load()
      if (!entries.has(id)) return false
      // Tombstones avoid replacing entries appended by another queue instance.
      append({ id, [SETTLED]: true })
      entries.delete(id)
      maybeRewrite()
      return true
    },

    /** Drop every entry for one share or peer (used when a share is removed). */
    dropWhere(predicate) {
      load()
      let dropped = 0
      for (const [id, entry] of entries) {
        if (predicate(entry)) {
          append({ id, [SETTLED]: true })
          entries.delete(id)
          dropped += 1
        }
      }
      if (dropped > 0) maybeRewrite()
      return dropped
    },

    /** Reset backoff after a peer comes back, so retries do not wait out the cap. */
    wake(peerId) {
      load()
      let woken = 0
      for (const [id, entry] of entries) {
        if (entry.peerId !== peerId) continue
        if ((entry.notBefore ?? 0) === 0) continue
        const next = { ...entry, notBefore: 0 }
        append(next)
        entries.set(id, next)
        woken += 1
      }
      if (woken > 0) maybeRewrite()
      return woken
    },

    /** A bounded, UI-safe snapshot. */
    snapshot(limit = 50) {
      load()
      return [...entries.values()]
        .sort((a, b) => (a.notBefore ?? 0) - (b.notBefore ?? 0))
        .slice(0, limit)
        .map((entry) => ({
          id: entry.id,
          shareId: entry.shareId,
          peerId: entry.peerId,
          op: entry.op,
          rel: entry.rel,
          size: entry.size ?? 0,
          attempts: entry.attempts ?? 0,
          notBefore: entry.notBefore ?? 0,
          lastError: entry.lastError ?? null,
        }))
    },
  }
}

/** A stable queue key: the same operation for the same pair collapses. */
export function queueKey(shareId, peerId, op, rel) {
  return `${shareId}\u0000${peerId}\u0000${op}\u0000${rel}`
}
