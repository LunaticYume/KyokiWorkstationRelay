import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { conflictName, foldPath, pathProblem } from './conflict.js'
import { OP, plan } from './diff.js'
import { hashBuffer, hashFile, hashStream, hashText } from './hash.js'
import {
  baselineOf, manifestOf, readIndex, recordLocal, recordLocalDelete,
  recordRemote, recordRemoteDelete, recordPeerError, setBaseline,
  sweepTombstones, writeIndex,
} from './index-store.js'
import { createQueue, queueKey } from './queue.js'
import { candidatesFor, createExcluder, scanTree } from './scan.js'
import { mergePartitions, mergeShares, reconcileMappings } from './metadata-sync.js'
import { isV2, mergeDoc, migrateDoc } from './groups.js'
import { isSafeId, safeChildPath } from './ids.js'
import { resolveMode } from './treerules.js'
import { copyFileInChunks, partPathOf, readStreamToPart, removeQuietly, resolveInside } from './transfer.js'

/**
 * The sync engine: one loop per share, one exchange per peer.
 *
 * Everything it needs is injected (`scan`, `endpoints`, `store`, `config`) so a
 * test can run two engines against two directories in one process, which is how
 * the round-trip behaviour is verified without a network.
 *
 * The engine never trusts a peer's clock and never treats a modification time as
 * a decision; `mtime` is carried along for display and for the one policy that
 * asks for the newer copy.
 */

const CONFLICT_LOG_LIMIT = 500

/**
 * The share's own mode and a peer's per-pair override both constrain direction;
 * the stricter of the two wins, so `send-only` can never be widened by a peer's
 * `both` (and `off` anywhere stops the pair outright).
 */
export function intersectDirections(shareDirection, peerDirection) {
  const rank = { off: 0, send: 1, receive: 2, both: 3 }
  const share = rank[shareDirection] ?? 3
  const peer = rank[peerDirection] ?? 3
  if (share === 0 || peer === 0) return 'off'
  if (share === 3) return peerDirection
  if (peer === 3) return shareDirection
  return shareDirection === peerDirection ? shareDirection : 'off'
}

export function createEngine({ store, config, endpoints = {}, logger = console, deviceId, deviceLabel = 'this-device', onSharePeer = null }) {
  const state = {
    running: false,
    lastScanAt: 0,
    lastCycleMs: 0,
    lastError: null,
    shares: new Map(), // shareId -> { scanning, lastAt, lastError, peers: Map<peerId, {...}> }
    metadata: new Map(), // peerId -> { at, partitions, shares, pending, error }
    offlinePeers: new Set(), // peerId whose last list() failed
    conflicts: [], // inbox entries
    pendingReads: 0,
    pendingBulkDeletes: new Map(), // `shareId|peerId` -> { shareId, peerId, count, at, reason }
    acceptedBulkDeletes: new Set(), // `shareId|peerId` confirmed by the user for one pass
  }

  const queue = createQueue(path.join(store.root, 'queue.jsonl'))
  const conflictLogFile = path.join(store.root, 'conflicts.jsonl')

  // ---------------------------------------------------------------- conflicts

  function loadConflicts() {
    try {
      const raw = fs.readFileSync(conflictLogFile, 'utf8')
      state.conflicts = raw.split('\n').filter((l) => l.trim() !== '').slice(-CONFLICT_LOG_LIMIT).map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      }).filter(Boolean)
      const byKey = new Map()
      for (const entry of state.conflicts) {
        const key = conflictKey(entry)
        if (byKey.has(key)) byKey.delete(key)
        byKey.set(key, entry)
      }
      state.conflicts = [...byKey.values()].slice(-CONFLICT_LOG_LIMIT)
    } catch {
      state.conflicts = []
    }
  }

  function conflictKey(entry) {
    return JSON.stringify([entry.shareId, entry.peerId, entry.rel])
  }

  function writeConflicts(entries) {
    fs.mkdirSync(store.root, { recursive: true })
    const tmp = conflictLogFile + '.tmp'
    const newline = String.fromCharCode(10)
    const body = entries.map((entry) => JSON.stringify(entry)).join(newline)
    fs.writeFileSync(tmp, body + (body === '' ? '' : newline))
    fs.renameSync(tmp, conflictLogFile)
  }

  function recordConflict(entry) {
    const key = conflictKey(entry)
    const next = state.conflicts.filter((candidate) => conflictKey(candidate) !== key)
    next.push(entry)
    const trimmed = next.slice(-CONFLICT_LOG_LIMIT)
    writeConflicts(trimmed)
    state.conflicts = trimmed
    return entry
  }

  loadConflicts()

  // ------------------------------------------------------------------ helpers

  function shareDir(shareId) {
    const dir = safeChildPath(store.root, 'shares', shareId)
    if (!dir) throw new Error(`invalid shareId for storage path: ${String(shareId)}`)
    return dir
  }

  function indexOf(share) {
    return readIndex(shareDir(share.shareId), share.shareId, deviceId)
  }

  function saveIndex(share, index) {
    writeIndex(shareDir(share.shareId), index)
  }

  function endpointFor(peer, share) {
    const factory = endpoints[peer.kind]
    if (typeof factory !== 'function') {
      throw new Error(`no transport for endpoint kind '${peer.kind}'`)
    }
    const shareId = typeof share?.shareId === 'string' ? share.shareId : undefined
    return factory(shareId === undefined ? peer : { ...peer, shareId }, shareId)
  }

  function directionFor(share, peerId) {
    const selection = Array.isArray(share.peers)
      ? share.peers.find((entry) => entry.peerId === peerId)
      : null
    const shareDirection = share.mode === 'send-only' ? 'send' : share.mode === 'receive-only' ? 'receive' : 'both'
    return intersectDirections(shareDirection, selection?.direction ?? 'both')
  }

  function operationAllowed(direction, op) {
    if (op === OP.CONFLICT) return direction !== 'off'
    if (direction === 'send') return op === OP.PUSH || op === OP.PUSH_DELETE
    if (direction === 'receive') return op === OP.PULL || op === OP.PULL_DELETE
    return direction === 'both'
  }

  function activePeersFor(share) {
    const peers = store.readPeers().peers ?? []
    const byId = new Map(peers.map((peer) => [peer.peerId, peer]))
    // A share may narrow the peer list; an empty list means "every enabled peer".
    const selected = Array.isArray(share.peers) && share.peers.length > 0
      ? share.peers
      : peers.filter((peer) => peer.enabled !== false).map((peer) => ({ peerId: peer.peerId, direction: 'both' }))

    const result = []
    for (const selection of selected) {
      const peer = byId.get(selection.peerId)
      if (!peer) continue
      if (peer.enabled === false) continue
      const direction = directionFor(share, selection.peerId)
      if (direction === 'off') continue
      result.push({ peer, direction })
    }
    return result
  }

  function ruleGuard(share) {
    const rules = share.rules ?? {}
    return (rel) => {
      const mode = resolveMode(rules, rel)
      return mode === 'include'
    }
  }

  // ------------------------------------------------------------------ scanning

  async function scanShare(share) {
    const record = state.shares.get(share.shareId) ?? { scanning: false, lastAt: 0, lastError: null, peers: new Map() }
    if (record.scanning) return record
    record.scanning = true
    const started = Date.now()
    try {
      const index = indexOf(share)
      const scan = scanTree(share.rootPath, {
        excludes: share.excludes ?? [],
        includeGit: Boolean(share.includeGit),
        isRuleSyncable: ruleGuard(share),
      })
      if (scan.rootMissing) {
        record.lastError = 'share root is missing on this device'
        record.incomplete = true
        record.lastAt = Date.now()
        record.scanning = false
        state.shares.set(share.shareId, record)
        return record
      }

      const complete = scan.complete !== false
      const { candidates, removed } = candidatesFor(scan, index.files)
      for (const rel of candidates) {
        const absolute = resolveInside(share.rootPath, rel)
        try {
          const hash = await hashFile(absolute)
          const stat = scan.entries[rel]
          recordLocal(index, rel, { hash, size: stat.size, mtime: stat.mtime })
        } catch (error) {
          record.lastError = `cannot read ${rel}: ${error?.code ?? error}`
        }
      }
      // An incomplete scan is not evidence that unseen files were deleted:
      // withhold every tombstone (and therefore every removal) this pass.
      if (complete) {
        for (const rel of removed) recordLocalDelete(index, rel)
      }

      sweepTombstones(index)
      saveIndex(share, index)
      record.incomplete = !complete
      if (!complete) {
        const problems = [...new Set(scan.skipped.map((entry) => entry.reason).filter((reason) => reason !== 'symlink'))]
        if (scan.truncated) problems.push('truncated')
        record.lastError = `scan incomplete: ${problems.length > 0 ? problems.join(', ') : 'partial scan'}; deletions withheld`
      } else {
        record.lastError = null
      }
      record.lastAt = Date.now()
      record.lastScanMs = Date.now() - started
      record.files = Object.keys(index.files).length
    } catch (error) {
      record.lastError = String(error?.message ?? error)
    } finally {
      record.scanning = false
      state.shares.set(share.shareId, record)
    }
    return record
  }

  // ----------------------------------------------------------------- exchange

  /**
   * Bring one dumb endpoint's hashes up to date. A remote whose stat disagrees
   * with its mirror has unknown content, so it is read once and remembered;
   * that read is the only expensive step a dumb endpoint ever needs.
   */
  async function hydrate(endpoint, listing, onHash) {
    const unknowns = []
    for (const [rel, entry] of listing) {
      if (typeof entry.hash === 'string') continue
      unknowns.push(rel)
    }
    for (const rel of unknowns) {
      const entry = listing.get(rel)
      let hash
      let size
      if (typeof endpoint.readFileStream === 'function') {
        // Stream the unknown content through the hash without ever holding the
        // whole file in memory.
        const readable = await endpoint.readFileStream(rel)
        let bytes = 0
        const measuring = (async function* () {
          for await (const chunk of readable) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            bytes += buffer.length
            yield buffer
          }
        })()
        hash = await hashStream(measuring)
        size = bytes
      } else {
        const buffer = await endpoint.readFile(rel)
        hash = hashBuffer(buffer)
        size = buffer.length
      }
      listing.set(rel, { ...entry, hash })
      onHash?.(rel, { hash, size, mtime: entry.mtime })
    }
    return listing
  }

  async function exchange(share, peer, direction) {
    const index = indexOf(share)
    const endpoint = endpointFor(peer, share)

    try {
      let listing
      try {
        listing = await endpoint.list()
        // Only an offline→online transition wakes retries immediately. Waking
        // after every successful list would make operation backoff meaningless.
        if (state.offlinePeers.delete(peer.peerId)) queue.wake(peer.peerId)
      } catch (error) {
        state.offlinePeers.add(peer.peerId)
        throw error
      }
      const listingComplete = listing.complete !== false
      const listingErrors = Array.isArray(listing.errors) ? listing.errors : []
      const hadUnknown = [...listing.values()].some((entry) => typeof entry.hash !== 'string')
      if (hadUnknown) {
        listing = await hydrate(endpoint, listing, (rel, entry) => {
          if (typeof endpoint.remember === 'function') endpoint.remember(rel, { ...entry, mtime: entry.mtime ?? Date.now() })
        })
      }
      const remoteManifest = {}
      const guard = ruleGuard(share)
      const isExcluded = createExcluder({ excludes: share.excludes ?? [], includeGit: Boolean(share.includeGit) })
      for (const [rel, entry] of listing) {
        if (typeof entry.hash !== 'string') continue
        if (!guard(rel) || isExcluded(rel, false)) continue
        remoteManifest[rel] = { hash: entry.hash, size: entry.size, mtime: entry.mtime, ver: null }
      }

      const baseline = baselineOf(index, peer.peerId)
      const planned = plan({ local: index.files, remote: remoteManifest, baseline, direction })
      const byOperation = new Map()
      const now = Date.now()
      for (const entry of queue.ready(Date.now(), 500)) {
        if (entry.shareId !== share.shareId || entry.peerId !== peer.peerId) continue
        if (!operationAllowed(direction, entry.op)) continue
        byOperation.set(`${entry.op}\u0000${entry.rel}`, entry)
      }
      for (const operation of planned.operations) {
        const key = `${operation.op}\u0000${operation.rel}`
        const queued = queue.all().find((entry) => entry.shareId === share.shareId && entry.peerId === peer.peerId && `${entry.op}\u0000${entry.rel}` === key)
        // Backoff applies to the planned form too; otherwise every cycle would
        // immediately retry the same failure and make the delay meaningless.
        if (queued && (queued.notBefore ?? 0) > now) {
          byOperation.delete(key)
          continue
        }
        byOperation.set(`${operation.op}\u0000${operation.rel}`, operation)
      }
      const rank = { [OP.PULL_DELETE]: 0, [OP.PUSH_DELETE]: 0, [OP.PULL]: 1, [OP.PUSH]: 2, [OP.CONFLICT]: 3 }
      let operations = [...byOperation.values()].sort((a, b) => (rank[a.op] ?? 4) - (rank[b.op] ?? 4) || a.rel.localeCompare(b.rel))

      const peerRecord = state.shares.get(share.shareId)?.peers
      const summary = { at: Date.now(), counts: planned.counts, applied: 0, failed: 0, pending: 0, error: null }
      const settledByRel = []
      const blockedRels = new Set()

      // Case/NFC collision maps for this pass: every path already on either
      // side, grouped by its casefolded, NFC-normalised key.
      const localFolded = new Map()
      for (const [rel, entry] of Object.entries(index.files)) {
        if (!entry || entry.deleted) continue
        const key = foldPath(rel)
        const bucket = localFolded.get(key)
        if (bucket) bucket.push(rel)
        else localFolded.set(key, [rel])
      }
      const remoteFolded = new Map()
      for (const rel of Object.keys(remoteManifest)) {
        const key = foldPath(rel)
        const bucket = remoteFolded.get(key)
        if (bucket) bucket.push(rel)
        else remoteFolded.set(key, [rel])
      }

      const blockReasonFor = (operation) => {
        if (operation.op !== OP.PULL && operation.op !== OP.PUSH && operation.op !== OP.CONFLICT) return null
        const rel = operation.rel
        const problem = pathProblem(rel)
        if (problem) return problem
        const key = foldPath(rel)
        const localOther = (localFolded.get(key) ?? []).find((candidate) => candidate !== rel)
        if (localOther !== undefined) return `case/NFC collision with local path '${localOther}'`
        const remoteOther = (remoteFolded.get(key) ?? []).find((candidate) => candidate !== rel)
        if (remoteOther !== undefined) return `case/NFC collision with remote path '${remoteOther}'`
        return null
      }

      // An incomplete remote listing is not evidence of deletion. Withhold
      // every delete and every operation that treats a missing remote entry as
      // a remote deletion, and surface the partial listing as a warning.
      if (!listingComplete) {
        const before = operations.length
        operations = operations.filter((operation) =>
          operation.op !== OP.PULL_DELETE
          && operation.op !== OP.PUSH_DELETE
          && !(operation.op === OP.PUSH && operation.resurrected === 'remote-deleted'))
        summary.incomplete = true
        summary.warning = `remote listing incomplete; skipped ${before - operations.length} deletion/absence-based operation(s)`
          + (listingErrors.length > 0 ? ` (${listingErrors[0]})` : '')
      }

      // Bulk delete protection: a mass disappearance is far more likely to be
      // an unmounted drive, broken listing or half-scanned tree than an
      // intentional cleanup, so it waits for explicit confirmation.
      if (listingComplete) {
        const bulkKey = `${share.shareId}|${peer.peerId}`
        const deleteOperations = operations.filter((operation) =>
          operation.op === OP.PULL_DELETE || operation.op === OP.PUSH_DELETE)
        if (deleteOperations.length > 0) {
          const localScanned = Object.values(index.files).filter((entry) => entry && !entry.deleted).length
          // A push-delete's local entry is already a tombstone from this scan;
          // measure it against the entries that were present before local
          // deletions, so deleting an entire share cannot slip under a 0/0 ratio.
          const pushDeleteCount = deleteOperations.filter((operation) => operation.op === OP.PUSH_DELETE).length
          const localPresent = localScanned + pushDeleteCount
          const ratio = localPresent > 0 ? deleteOperations.length / localPresent : 0
          const remoteEmpty = Object.keys(remoteManifest).length === 0
          const baselineWasNonEmpty = Object.keys(baseline).length > 0
          let bulkReason = null
          if (deleteOperations.length > 20 && ratio > 0.10) {
            bulkReason = `bulk delete would remove ${deleteOperations.length} of ${localPresent} local entries (${Math.round(ratio * 100)}%)`
          } else if (remoteEmpty && localPresent > 0 && baselineWasNonEmpty) {
            bulkReason = `remote listing is empty while ${localPresent} local entries and a previous baseline exist`
          }
          if (bulkReason) {
            const accepted = state.acceptedBulkDeletes.has(bulkKey)
            // A confirmation applies to exactly one pass.
            state.acceptedBulkDeletes.delete(bulkKey)
            if (accepted) {
              state.pendingBulkDeletes.delete(bulkKey)
            } else {
              operations = operations.filter((operation) =>
                operation.op !== OP.PULL_DELETE && operation.op !== OP.PUSH_DELETE)
              state.pendingBulkDeletes.set(bulkKey, {
                shareId: share.shareId,
                peerId: peer.peerId,
                count: deleteOperations.length,
                at: Date.now(),
                reason: bulkReason,
              })
              summary.pausedDeletes = { count: deleteOperations.length, reason: bulkReason }
            }
          } else {
            state.acceptedBulkDeletes.delete(bulkKey)
            state.pendingBulkDeletes.delete(bulkKey)
          }
        } else {
          state.acceptedBulkDeletes.delete(bulkKey)
          state.pendingBulkDeletes.delete(bulkKey)
        }
      }

      // Resolve every blocked write before touching disk so a deletion paired
      // with a blocked rename/case-variant write cannot remove the original.
      const blockedWrites = new Map()
      for (const operation of operations) {
        if (operation.op !== OP.PULL && operation.op !== OP.PUSH && operation.op !== OP.CONFLICT) continue
        const reason = blockReasonFor(operation)
        if (reason) blockedWrites.set(`${operation.op}\u0000${operation.rel}`, reason)
      }
      const blockedFoldKeys = new Map()
      for (const [key, reason] of blockedWrites) {
        const rel = key.slice(key.indexOf('\u0000') + 1)
        const fold = foldPath(rel)
        if (!blockedFoldKeys.has(fold)) blockedFoldKeys.set(fold, { rel, reason })
      }
      for (const operation of operations) {
        if (operation.op !== OP.PULL_DELETE && operation.op !== OP.PUSH_DELETE) continue
        const collision = blockedFoldKeys.get(foldPath(operation.rel))
        if (collision) {
          blockedWrites.set(`${operation.op}\u0000${operation.rel}`, `deletion withheld: path collision with '${collision.rel}'`)
        }
      }

      for (const operation of operations) {
        const id = queueKey(share.shareId, peer.peerId, operation.op, operation.rel)
        try {
          const blocked = blockedWrites.get(`${operation.op}\u0000${operation.rel}`)
          if (blocked) {
            summary.failed += 1
            summary.blocked = (summary.blocked ?? 0) + 1
            if (!summary.error) summary.error = `blocked ${operation.rel}: ${blocked}`
            blockedRels.add(operation.rel)
            const localEntry = index.files[operation.rel]
            const remoteEntry = remoteManifest[operation.rel]
            recordConflict({
              at: Date.now(),
              shareId: share.shareId,
              peerId: peer.peerId,
              rel: operation.rel,
              policy: config.conflictPolicy,
              status: 'blocked',
              reason: blocked,
              local: {
                hash: operation.localHash ?? (localEntry?.deleted ? null : localEntry?.hash ?? null),
                size: operation.localSize ?? localEntry?.size ?? 0,
                mtime: operation.localMtime ?? localEntry?.mtime ?? 0,
              },
              remote: {
                hash: operation.remoteHash ?? remoteEntry?.hash ?? null,
                size: operation.remoteSize ?? remoteEntry?.size ?? 0,
                mtime: operation.remoteMtime ?? remoteEntry?.mtime ?? 0,
              },
            })
            // A path collision is not transient: do not enqueue it for retry.
            queue.settle(id)
            continue
          }
          if (operation.op === OP.PULL) {
            const settled = await applyPull(share, endpoint, index, {
              ...operation,
              remoteHash: remoteManifest[operation.rel]?.hash ?? operation.remoteHash,
            })
            settledByRel.push({ rel: operation.rel, hash: settled.hash, ver: settled.ver })
            summary.applied += 1
          } else if (operation.op === OP.PUSH) {
            const settled = await applyPush(share, endpoint, index, operation)
            settledByRel.push({ rel: operation.rel, hash: settled.hash, ver: settled.ver })
            summary.applied += 1
          } else if (operation.op === OP.PULL_DELETE) {
            await applyLocalDelete(share, index, operation)
            settledByRel.push({ rel: operation.rel, hash: null, ver: operation.ver })
            summary.applied += 1
          } else if (operation.op === OP.PUSH_DELETE) {
            await endpoint.deleteFile(operation.rel)
            settledByRel.push({ rel: operation.rel, hash: null, ver: operation.localVer })
            summary.applied += 1
          } else if (operation.op === OP.CONFLICT) {
            const resolved = await applyConflict(share, endpoint, index, operation, peer)
            if (resolved.status === 'pending') {
              summary.pending += 1
              recordConflict({
                at: Date.now(),
                shareId: share.shareId,
                peerId: peer.peerId,
                rel: operation.rel,
                policy: config.conflictPolicy,
                status: 'pending',
                local: { hash: operation.localHash, size: operation.localSize, mtime: operation.localMtime },
                remote: { hash: operation.remoteHash, size: operation.remoteSize, mtime: operation.remoteMtime },
              })
              // A user decision, not a transient transport failure: never enqueue.
              continue
            }
            summary.applied += 1
            settledByRel.push({ rel: operation.rel, hash: resolved.baselineHash, ver: resolved.ver })
            recordConflict({
              at: Date.now(),
              shareId: share.shareId,
              peerId: peer.peerId,
              rel: operation.rel,
              policy: config.conflictPolicy,
              status: resolved.status,
              preservedAs: resolved.preservedAs ?? null,
              local: { hash: operation.localHash, size: operation.localSize, mtime: operation.localMtime },
              remote: { hash: operation.remoteHash, size: operation.remoteSize, mtime: operation.remoteMtime },
            })
          }
          queue.settle(id)
        } catch (error) {
          summary.failed += 1
          summary.error = String(error?.message ?? error)
          queue.enqueue({ ...operation, id, shareId: share.shareId, peerId: peer.peerId })
          queue.fail(id, error)
          recordPeerError(index, peer.peerId, summary.error)
        }
      }

      // Advance the baseline only for operations that actually settled. Failed
      // operations remain queued with their backoff and will be retried.
      const localAfter = indexOf(share)
      const next = { ...baseline }
      for (const settled of settledByRel) {
        next[settled.rel] = { hash: settled.hash, ver: settled.ver ?? null }
      }
      for (const [rel, entry] of Object.entries(remoteManifest)) {
        if (blockedRels.has(rel)) continue
        if (next[rel]) continue
        const local = localAfter.files[rel]
        if (!local || local.deleted) continue
        if (local.hash === entry.hash) next[rel] = { hash: local.hash, ver: local.ver ?? null }
      }
      setBaseline(index, peer.peerId, next)
      saveIndex(share, index)

      if (peerRecord) peerRecord.set(peer.peerId, summary)
      const shareRecord = state.shares.get(share.shareId)
      if (shareRecord) {
        if (!shareRecord.peers) shareRecord.peers = new Map()
        shareRecord.peers.set(peer.peerId, summary)
      }
      return summary
    } finally {
      try {
        await endpoint.close?.()
      } catch (error) {
        logger.warn?.(`kyoki-workstation-relay: closing ${peer.peerId} failed: ${error?.message ?? error}`)
      }
    }
  }

  async function applyPull(share, endpoint, index, operation) {
    const target = resolveInside(share.rootPath, operation.rel)
    const readable = typeof endpoint.readFileStream === 'function'
      ? await endpoint.readFileStream(operation.rel)
      : Readable.from(await endpoint.readFile(operation.rel))
    const result = await readStreamToPart(readable, target, {
      mtime: operation.mtime,
      expectedHash: operation.remoteHash || undefined,
      expectedSize: Number.isFinite(operation.size) ? operation.size : undefined,
    })
    const recorded = recordRemote(index, operation.rel, {
      hash: result.hash,
      size: result.size,
      mtime: operation.mtime ?? Date.now(),
      ver: operation.ver,
    })
    return { hash: recorded.hash, ver: recorded.ver }
  }

  async function applyPush(share, endpoint, index, operation) {
    const target = resolveInside(share.rootPath, operation.rel)
    const stat = await fs.promises.stat(target)
    const hash = await hashFile(target)
    const meta = { hash, size: stat.size, mtime: operation.mtime }
    if (typeof endpoint.writeFileStream === 'function') {
      await endpoint.writeFileStream(operation.rel, fs.createReadStream(target, { highWaterMark: 1024 * 1024 }), meta)
    } else {
      const buffer = await fs.promises.readFile(target)
      await endpoint.writeFile(operation.rel, buffer, meta)
    }
    if (typeof endpoint.remember === 'function') {
      endpoint.remember(operation.rel, { hash, size: stat.size, mtime: operation.mtime ?? Date.now() })
    }
    return { hash, ver: operation.ver }
  }

  async function applyLocalDelete(share, index, operation) {
    const target = resolveInside(share.rootPath, operation.rel)
    removeQuietly(partPathOf(target))
    // A locked file is a failed operation, not a deletion. Let the caller count
    // and retry it; recording a tombstone here would lose track of real data.
    fs.rmSync(target, { force: true })
    recordRemoteDelete(index, operation.rel, { ver: operation.ver })
  }

  function preservedNameFor(share, peer, operation) {
    const same = state.conflicts.find((entry) =>
      entry.shareId === share.shareId && entry.peerId === peer.peerId && entry.rel === operation.rel
      && entry.preservedAs && entry.local?.hash === operation.localHash && entry.remote?.hash === operation.remoteHash)
    return same?.preservedAs ?? conflictName(operation.rel, { deviceLabel: peer.label ?? peer.peerId })
  }

  /** Preserve the peer's losing version once, streaming it beside the local file. */
  async function preserveRemote(share, endpoint, rel, keep, { mtime, hash, size } = {}) {
    const target = resolveInside(share.rootPath, keep)
    if (hash && fs.existsSync(target) && await hashFile(target) === hash) {
      const stat = await fs.promises.stat(target)
      return { hash, size: stat.size }
    }
    const readable = typeof endpoint.readFileStream === 'function'
      ? await endpoint.readFileStream(rel)
      : Readable.from(await endpoint.readFile(rel))
    return readStreamToPart(readable, target, { mtime, expectedHash: hash || undefined, expectedSize: size })
  }

  /** Preserve this device's losing version once, beside the winning file. */
  async function preserveLocal(share, rel, keep, { mtime, hash } = {}) {
    const source = resolveInside(share.rootPath, rel)
    const target = resolveInside(share.rootPath, keep)
    if (hash && fs.existsSync(target) && await hashFile(target) === hash) {
      const stat = await fs.promises.stat(target)
      return { hash, size: stat.size }
    }
    return copyFileInChunks(source, target, { mtime, expectedHash: hash || undefined })
  }

  /**
   * Resolve one conflict to a state that the next plan can settle. A local win
   * is pushed when direction permits; a receive-only share instead baselines the
   * already-reviewed remote hash so it is neither pushed nor pulled back.
   */
  async function applyConflict(share, endpoint, index, operation, peer) {
    const policy = config.conflictPolicy ?? 'keep-both'
    if (policy === 'ask') return { status: 'pending' }

    const direction = directionFor(share, peer.peerId)
    let localWins = policy === 'latest-mtime'
      ? (operation.localMtime ?? 0) >= (operation.remoteMtime ?? 0)
      : true
    // A one-way pair cannot apply a remote winner without violating its mode.
    if (direction !== 'both') localWins = true
    const keep = preservedNameFor(share, peer, operation)

    if (localWins) {
      await preserveRemote(share, endpoint, operation.rel, keep, {
        mtime: operation.remoteMtime,
        hash: operation.remoteHash,
        size: operation.remoteSize,
      })
      if (operationAllowed(direction, OP.PUSH)) {
        await applyPush(share, endpoint, index, operation)
      }
      return {
        status: policy === 'latest-mtime' ? 'take-local' : 'keep-both',
        baselineHash: operationAllowed(direction, OP.PUSH) ? operation.localHash : operation.remoteHash,
        ver: operation.localVer,
        preservedAs: keep,
      }
    }

    if (!operationAllowed(direction, OP.PULL)) throw new Error('remote conflict winner is not allowed by this share direction')
    await preserveLocal(share, operation.rel, keep, { mtime: operation.localMtime, hash: operation.localHash })
    const settled = await applyPull(share, endpoint, index, {
      ...operation,
      op: OP.PULL,
      hash: operation.remoteHash,
      size: operation.remoteSize,
      mtime: operation.remoteMtime,
      ver: operation.remoteVer,
    })
    return { status: 'take-remote', baselineHash: settled.hash, ver: settled.ver, preservedAs: keep }
  }

  // -------------------------------------------------------------------- loop

  async function cycle(options = {}) {
    if (state.running) return
    const cfg = config
    if (cfg.enabled === false) return
    const only = options.shareIds ?? cfg.shareIds ?? null
    state.running = true
    const started = Date.now()
    state.lastError = null
    try {
      const shares = store.readShares().shares.filter((share) => share.syncEnabled !== false)
      for (const share of shares) {
        if (only && !only.includes(share.shareId)) continue
        await scanShare(share)
        for (const { peer, direction } of activePeersFor(share)) {
          try {
            await exchange(share, peer, direction)
          } catch (error) {
            state.lastError = `${peer.peerId}: ${error?.message ?? error}`
            const record = state.shares.get(share.shareId)
            if (record) {
              if (!record.peers) record.peers = new Map()
              record.peers.set(peer.peerId, { at: Date.now(), error: state.lastError, counts: {} })
            }
          }
        }
      }
      // Metadata describes the whole inventory, so it rides once per peer after
      // the per-share passes rather than once per share. A targeted run still
      // refreshes it, because the page showing it is what the user is watching.
      const metadataPeers = new Map()
      for (const share of shares) {
        for (const { peer } of activePeersFor(share)) {
          if (typeof endpoints[peer.kind] !== 'function') continue
          metadataPeers.set(peer.peerId, peer)
        }
      }
      for (const peer of metadataPeers.values()) await syncMetadata(peer)
      if (typeof onSharePeer === 'function') {
        for (const share of shares) {
          if (only && !only.includes(share.shareId)) continue
          for (const { peer, direction } of activePeersFor(share)) {
            try { await onSharePeer({ share, peer, direction }) }
            catch (error) { logger.warn?.(`session sync failed for ${share.shareId} → ${peer.peerId}: ${error?.message ?? error}`) }
          }
        }
      }
      if (state.lastError === null) state.lastError = null
    } catch (error) {
      state.lastError = String(error?.message ?? error)
    } finally {
      state.running = false
      state.lastScanAt = Date.now()
      state.lastCycleMs = Date.now() - started
    }
  }

  function status() {
    const shares = [...state.shares.entries()].map(([shareId, record]) => ({
      shareId,
      lastAt: record.lastAt ?? 0,
      lastError: record.lastError ?? null,
      incomplete: Boolean(record.incomplete),
      files: record.files ?? 0,
      peers: [...(record.peers ?? new Map()).entries()].map(([peerId, summary]) => ({
        peerId,
        at: summary.at ?? 0,
        counts: summary.counts ?? {},
        applied: summary.applied ?? 0,
        failed: summary.failed ?? 0,
        pending: summary.pending ?? 0,
        error: summary.error ?? null,
        incomplete: Boolean(summary.incomplete),
        warning: summary.warning ?? null,
        pausedDeletes: summary.pausedDeletes ?? null,
        blocked: summary.blocked ?? 0,
      })),
    }))
    return {
      state: state.running ? 'syncing' : 'idle',
      lastScanAt: state.lastScanAt,
      lastCycleMs: state.lastCycleMs,
      lastError: state.lastError,
      queueDepth: queue.size(),
      queue: queue.snapshot(20),
      conflicts: state.conflicts.filter((c) => c.status === 'pending'),
      recentConflicts: state.conflicts.filter((c) => c.status !== 'pending').slice(-50),
      pendingBulkDeletes: [...state.pendingBulkDeletes.values()].map((entry) => ({ ...entry })),
      mappingsPending: pendingMappings().length,
      metadata: [...state.metadata.entries()].map(([peerId, summary]) => ({
        peerId,
        at: summary.at ?? 0,
        partitions: Boolean(summary.partitions),
        shares: Boolean(summary.shares),
        pending: summary.pending ?? 0,
        error: summary.error ?? null,
      })),
      shares,
    }
  }

  function bulkDeleteKey(shareId, peerId) {
    return `${shareId}|${peerId}`
  }

  /** Confirm one paused bulk delete (or empty-remote deletion) for the next pass. */
  function acceptBulkDelete({ shareId, peerId } = {}) {
    if (typeof shareId !== 'string' || shareId === '' || typeof peerId !== 'string' || peerId === '') {
      return { ok: false, error: 'acceptBulkDelete: shareId and peerId are required' }
    }
    const key = bulkDeleteKey(shareId, peerId)
    const pending = state.pendingBulkDeletes.get(key) ?? null
    state.pendingBulkDeletes.delete(key)
    state.acceptedBulkDeletes.add(key)
    return { ok: true, shareId, peerId, count: pending?.count ?? 0 }
  }

  /** Dismiss the prompt without authorising any deletion. */
  function dismissBulkDelete({ shareId, peerId } = {}) {
    if (typeof shareId !== 'string' || shareId === '' || typeof peerId !== 'string' || peerId === '') {
      return { ok: false, error: 'dismissBulkDelete: shareId and peerId are required' }
    }
    const key = bulkDeleteKey(shareId, peerId)
    const pending = state.pendingBulkDeletes.get(key) ?? null
    state.pendingBulkDeletes.delete(key)
    return { ok: true, shareId, peerId, dismissed: pending !== null }
  }

  /**
   * Settle one parked conflict.
   *
   * `local` and `keep-both` both keep this device's copy under its own name and
   * preserve the peer's version beside it; `remote` is the only decision that
   * replaces the local file, and it preserves the local version first.
   */
  async function resolveConflict({ shareId, peerId, rel, decision }) {
    const share = store.readShares().shares.find((entry) => entry.shareId === shareId)
    if (!share) return { ok: false, error: `no share '${shareId}'` }
    const peer = (store.readPeers().peers ?? []).find((entry) => entry.peerId === peerId)
    if (!peer) return { ok: false, error: `no peer '${peerId}'` }
    const pending = state.conflicts.find((entry) => entry.status === 'pending' && entry.shareId === shareId && entry.peerId === peerId && entry.rel === rel)
    if (!pending) return { ok: false, error: 'that conflict is not pending' }

    const endpoint = endpointFor(peer, share)
    const index = indexOf(share)
    const direction = directionFor(share, peerId)
    const operation = {
      rel,
      localHash: pending.local?.hash ?? null,
      remoteHash: pending.remote?.hash ?? null,
      localSize: pending.local?.size ?? 0,
      remoteSize: pending.remote?.size ?? 0,
      localMtime: pending.local?.mtime ?? 0,
      remoteMtime: pending.remote?.mtime ?? 0,
      localVer: pending.local?.ver ?? null,
      remoteVer: pending.remote?.ver ?? null,
    }
    const keep = pending.preservedAs ?? preservedNameFor(share, peer, operation)

    try {
      let baselineHash
      if (decision === 'remote') {
        if (!operationAllowed(direction, OP.PULL)) return { ok: false, error: 'this share is not allowed to pull the remote version' }
        await preserveLocal(share, rel, keep, { mtime: operation.localMtime, hash: operation.localHash })
        const settled = await applyPull(share, endpoint, index, {
          ...operation,
          op: OP.PULL,
          size: operation.remoteSize,
          mtime: operation.remoteMtime,
          ver: operation.remoteVer,
        })
        baselineHash = settled.hash
      } else {
        await preserveRemote(share, endpoint, rel, keep, {
          mtime: operation.remoteMtime,
          hash: operation.remoteHash,
          size: operation.remoteSize,
        })
        if (operationAllowed(direction, OP.PUSH)) {
          await applyPush(share, endpoint, index, { ...operation, size: operation.localSize, mtime: operation.localMtime })
        }
        baselineHash = operationAllowed(direction, OP.PUSH) ? operation.localHash : operation.remoteHash
      }

      index.baselines[peerId] = {
        ...(index.baselines[peerId] ?? {}),
        [rel]: { hash: baselineHash, ver: null },
      }
      saveIndex(share, index)

      recordConflict({
        ...pending,
        at: pending.at ?? Date.now(),
        resolvedAt: Date.now(),
        status: decision,
        preservedAs: keep,
      })
      return { ok: true, decision, preservedAs: keep }
    } finally {
      await endpoint.close?.()
    }
  }

  /**
   * Scan if this share's index is older than `maxAgeMs`.
   *
   * A peer asking for a manifest must not be told about a stale tree, and the
   * periodic cycle alone is too slow to answer a request that follows a write.
   */
  async function ensureScanned(share, maxAgeMs = 2000) {
    const record = state.shares.get(share.shareId)
    if (record && record.scanning) return record
    if (record && Date.now() - (record.lastAt ?? 0) < maxAgeMs) return record
    return scanShare(share)
  }

  /**
   * Exchange workspace and partition metadata with one peer.
   *
   * Runs once per peer per cycle rather than per share: the documents describe a
   * device's whole inventory. Only identity and presentation cross the wire, so
   * this never rewrites a share's local path — an unknown share id becomes a
   * pending mapping for the user to place.
   */
  async function syncMetadata(peer) {
    const endpoint = endpointFor(peer)
    if (typeof endpoint.readMetadata !== 'function') return null
    try {
      const remote = await endpoint.readMetadata()
      if (!remote || typeof remote !== 'object') return null

      const shareDoc = store.readShares()
      let partitions = store.readPartitions()
      if (!isV2(partitions)) {
        partitions = migrateDoc(partitions, { deviceId, shares: shareDoc.shares })
        store.writePartitions(partitions)
      }
      let partitionsChanged = false
      if (remote.partitions && remote.partitions.version === 2) {
        // Grouping v2: per-record Lamport revisions and tombstones, so merges
        // are deterministic and deletions survive stale snapshots.
        const merged = mergeDoc(partitions, remote.partitions, { deviceId })
        if (merged.changed) {
          store.writePartitions(merged.doc)
          partitionsChanged = true
        }
      } else {
        const mergedPartitions = mergePartitions(partitions, {
          at: remote.at,
          groups: remote.partitions?.groups ?? [],
          members: remote.partitions?.members ?? {},
        })
        if (mergedPartitions.changed) {
          store.writePartitions(mergedPartitions.doc)
          partitionsChanged = true
        }
      }

      const mergedShares = mergeShares(shareDoc.shares, remote, { fromPeerId: peer.peerId })
      if (mergedShares.changed) store.writeShares({ ...shareDoc, shares: mergedShares.shares })

      const mappingDoc = store.readMappings()
      const pending = reconcileMappings(
        mappingDoc.pending,
        mergedShares.pending,
        mergedShares.shares.map((share) => share.shareId),
      )
      const mappingsChanged = JSON.stringify(pending) !== JSON.stringify(mappingDoc.pending)
      const offers = {
        at: Date.now(), deviceId: remote.deviceId ?? null,
        groups: (Array.isArray(remote.partitions?.groups) ? remote.partitions.groups : [])
          .filter((group) => group && typeof group.id === 'string' && !group.deleted)
          .map((group) => ({ id: group.id, title: group.title ?? '', parentId: group.parentId ?? null, order: group.order ?? 0 })),
        workspaces: (Array.isArray(remote.workspaceOffers) ? remote.workspaceOffers : [])
          .filter((entry) => entry && typeof entry.shareId === 'string' && isSafeId(entry.shareId) && typeof entry.relativeDir === 'string' && typeof entry.leafName === 'string')
          .map((entry) => ({ shareId: entry.shareId, groupId: entry.groupId ?? null, relativeDir: entry.relativeDir, leafName: entry.leafName, displayTitle: entry.displayTitle ?? entry.leafName })),
      }
      const previousOffers = mappingDoc.peerOffers?.[peer.peerId]
      const offersChanged = JSON.stringify(previousOffers?.groups) !== JSON.stringify(offers.groups) || JSON.stringify(previousOffers?.workspaces) !== JSON.stringify(offers.workspaces)
      if (mappingsChanged || offersChanged) {
        store.writeMappings({ ...mappingDoc, pending, peerOffers: { ...(mappingDoc.peerOffers ?? {}), [peer.peerId]: offers } })
      }

      const summary = {
        at: Date.now(),
        partitions: partitionsChanged,
        shares: mergedShares.changed,
        pending: pending.length,
        error: null,
      }
      state.metadata.set(peer.peerId, summary)
      return summary
    } catch (error) {
      const summary = { at: Date.now(), partitions: false, shares: false, pending: 0, error: String(error?.message ?? error) }
      state.metadata.set(peer.peerId, summary)
      return summary
    } finally {
      await endpoint.close?.()
    }
  }

  /** The mappings a user still owes: a peer's share with no local directory yet. */
  function pendingMappings() {
    return store.readMappings().pending ?? []
  }

  /** Observe one share without syncing (used by the page's rules view). */
  async function inspectShare(shareId) {
    const share = store.readShares().shares.find((s) => s.shareId === shareId)
    if (!share) throw new Error(`no share '${shareId}'`)
    const scan = scanTree(share.rootPath, {
      excludes: share.excludes ?? [],
      includeGit: Boolean(share.includeGit),
      isRuleSyncable: ruleGuard(share),
    })
    const index = indexOf(share)
    return {
      shareId,
      rootMissing: scan.rootMissing,
      complete: scan.complete !== false,
      entries: Object.keys(scan.entries).length,
      indexed: Object.keys(index.files).length,
      skipped: scan.skipped.slice(0, 50),
      peers: activePeersFor(share).map(({ peer, direction }) => ({ peerId: peer.peerId, kind: peer.kind, direction })),
    }
  }

  return {
    cycle, status, scanShare, ensureScanned, exchange, syncMetadata, pendingMappings, directionFor,
    inspectShare, resolveConflict, acceptBulkDelete, dismissBulkDelete, queue, state, deviceId, deviceLabel,
  }
}

/** A stable per-installation device id, kept beside the plugin's own documents. */
export function ensureDeviceId(store) {
  const file = path.join(store.root, 'device.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed.deviceId === 'string' && parsed.deviceId !== '') return parsed
  } catch {
    // First run.
  }
  const record = { deviceId: crypto.randomUUID(), label: hashText(crypto.randomUUID()).slice(0, 6), at: Date.now() }
  fs.mkdirSync(store.root, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(record, null, 2))
  return record
}
