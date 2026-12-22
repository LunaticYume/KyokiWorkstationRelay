/**
 * The planner: three snapshots in, one operation list out.
 *
 * Inputs are deliberately plain data so this module stays pure and testable:
 *   local    — this device's index `files` map (`deleted: true` marks a tombstone)
 *   remote   — the peer's offered manifest, present files only
 *   baseline — the last state both devices agreed on
 *
 * The comparison is per file and pairwise against the baseline, never by time.
 * `mtime` rides along for display and for the one policy that needs it.
 */

export const OP = {
  NOOP: 'noop',
  PUSH: 'push',
  PULL: 'pull',
  PUSH_DELETE: 'push-delete',
  PULL_DELETE: 'pull-delete',
  CONFLICT: 'conflict',
}

function hashOf(entry) {
  if (!entry) return null
  if (entry.deleted) return null
  return typeof entry.hash === 'string' ? entry.hash : null
}

/**
 * Plan one exchange.
 *
 * @returns `{ operations, counts }`; `operations` is ordered so deletions run
 *   before transfers (a rename is a delete plus a write, and the delete must not
 *   orphan the new path).
 */
export function plan({ local = {}, remote = {}, baseline = {}, direction = 'both' } = {}) {
  const rels = new Set([
    ...Object.keys(local),
    ...Object.keys(remote),
    ...Object.keys(baseline),
  ])

  const operations = []
  for (const rel of rels) {
    const localEntry = local[rel]
    const remoteEntry = remote[rel]
    const baselineEntry = baseline[rel]

    const L = hashOf(localEntry)
    const R = hashOf(remoteEntry)
    const B = hashOf(baselineEntry)

    if (L === R) continue

    const localChanged = L !== B
    const remoteChanged = R !== B

    let operation = null
    if (localChanged && remoteChanged) {
      operation = classifyConflict(rel, L, R, localEntry, remoteEntry)
    } else if (localChanged) {
      operation = L === null
        ? { op: OP.PUSH_DELETE, rel, size: 0, mtime: localEntry?.mtime ?? 0, ver: localEntry?.ver ?? null }
        : { op: OP.PUSH, rel, size: localEntry?.size ?? 0, mtime: localEntry?.mtime ?? 0, ver: localEntry?.ver ?? null }
    } else if (remoteChanged) {
      operation = R === null
        ? { op: OP.PULL_DELETE, rel, ver: remoteEntry?.ver ?? null }
        : { op: OP.PULL, rel, size: remoteEntry?.size ?? 0, mtime: remoteEntry?.mtime ?? 0, ver: remoteEntry?.ver ?? null }
    }

    if (!operation) continue
    if (!directionAllows(direction, operation.op)) continue
    operations.push(operation)
  }

  operations.sort((a, b) => order(a.op) - order(b.op) || a.rel.localeCompare(b.rel))

  const counts = {}
  for (const operation of operations) counts[operation.op] = (counts[operation.op] ?? 0) + 1
  return { operations, counts }
}

/**
 * Both sides moved away from the baseline. A delete racing a modification is
 * not a content conflict: the modification wins and the file comes back, which
 * is what the plan promises the user. Only two different surviving contents
 * need a real decision.
 */
function classifyConflict(rel, L, R, localEntry, remoteEntry) {
  if (L === null && R !== null) {
    return { op: OP.PULL, rel, size: remoteEntry?.size ?? 0, mtime: remoteEntry?.mtime ?? 0, ver: remoteEntry?.ver ?? null, resurrected: 'local-deleted' }
  }
  if (R === null && L !== null) {
    return { op: OP.PUSH, rel, size: localEntry?.size ?? 0, mtime: localEntry?.mtime ?? 0, ver: localEntry?.ver ?? null, resurrected: 'remote-deleted' }
  }
  return {
    op: OP.CONFLICT,
    rel,
    localHash: L,
    remoteHash: R,
    localSize: localEntry?.size ?? 0,
    remoteSize: remoteEntry?.size ?? 0,
    localMtime: localEntry?.mtime ?? 0,
    remoteMtime: remoteEntry?.mtime ?? 0,
    localVer: localEntry?.ver ?? null,
    remoteVer: remoteEntry?.ver ?? null,
  }
}

function directionAllows(direction, op) {
  // Conflicts are planned for one-way pairs too; the engine resolves them using
  // only the operations that the pair's direction permits.
  if (op === OP.CONFLICT) return direction !== 'off'
  switch (direction) {
    case 'send':
      return op === OP.PUSH || op === OP.PUSH_DELETE
    case 'receive':
      return op === OP.PULL || op === OP.PULL_DELETE
    case 'off':
      return false
    case 'both':
    default:
      return true
  }
}

function order(op) {
  // Deletions first, then pulls, then pushes, then conflicts for the inbox.
  switch (op) {
    case OP.PUSH_DELETE:
    case OP.PULL_DELETE:
      return 0
    case OP.PULL:
      return 1
    case OP.PUSH:
      return 2
    case OP.CONFLICT:
      return 3
    default:
      return 4
  }
}

/** Whether an operation writes to the local tree (as opposed to the peer's). */
export function isInbound(op) {
  return op === OP.PULL || op === OP.PULL_DELETE
}

/**
 * The baseline after one exchange: only the files both sides now agree on.
 *
 * A conflict that was left pending must NOT advance the baseline for its path,
 * otherwise the next pass would read the unresolved pair as "one side changed"
 * and silently overwrite a decision the user still owes.
 */
export function nextBaseline({ local = {}, remote = {}, operations = [], pendingConflicts = [] } = {}) {
  const pending = new Set(pendingConflicts)
  const next = {}
  for (const rel of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (pending.has(rel)) continue
    const localHash = hashOf(local[rel])
    const remoteHash = hashOf(remote[rel])
    if (localHash !== remoteHash) continue
    const entry = local[rel] ?? remote[rel]
    next[rel] = { hash: localHash, ver: entry?.ver ?? null }
  }
  void operations
  return next
}
