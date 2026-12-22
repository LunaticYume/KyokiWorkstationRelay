import { hashText } from '../hash.js'
import { hashEvent } from './bundle.js'
import { canonicalJson, syncError } from './util.js'

/**
 * Pure comparison / planning over bundles. Nothing here touches the
 * filesystem; archive.js and the endpoints use these decisions to act.
 */

/** Hash every event in order (index = seq for a validated event list). */
export function eventHashList(events) {
  if (!Array.isArray(events)) throw syncError('INVALID_EVENTS', 'events must be an array')
  return events.map((event) => hashEvent(event))
}

/**
 * Compare two event lists by event content hash.
 *
 * @returns {{kind:'identical'}
 *   | {kind:'remoteAhead', appendEvents: object[], commonLength: number}
 *   | {kind:'localAhead', aheadLength: number}
 *   | {kind:'diverged', atSeq: number}}
 */
export function compareEvents(localEvents, remoteEvents) {
  const localHashes = eventHashList(localEvents)
  const remoteHashes = eventHashList(remoteEvents)
  const common = Math.min(localHashes.length, remoteHashes.length)
  for (let i = 0; i < common; i++) {
    if (localHashes[i] !== remoteHashes[i]) return { kind: 'diverged', atSeq: i }
  }
  if (localHashes.length === remoteHashes.length) return { kind: 'identical' }
  if (remoteHashes.length > localHashes.length) {
    return { kind: 'remoteAhead', appendEvents: remoteEvents.slice(common), commonLength: common }
  }
  return { kind: 'localAhead', aheadLength: localHashes.length - common }
}

/** Validate the in-memory shape of a bundle and index its sessions by id. */
export function indexBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw syncError('INVALID_BUNDLE', 'bundle must be an object')
  }
  const manifest = bundle.manifest
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.sessions)) {
    throw syncError('INVALID_BUNDLE', 'bundle.manifest.sessions must be an array')
  }
  if (!Array.isArray(bundle.sessions)) throw syncError('INVALID_BUNDLE', 'bundle.sessions must be an array')

  const eventsById = new Map()
  for (const session of bundle.sessions) {
    if (!session || typeof session.sessionId !== 'string' || !Array.isArray(session.events)) {
      throw syncError('INVALID_BUNDLE', 'bundle.sessions entries need sessionId and events')
    }
    if (eventsById.has(session.sessionId)) throw syncError('INVALID_BUNDLE', `duplicate session in bundle.sessions: ${session.sessionId}`)
    eventsById.set(session.sessionId, session.events)
  }

  const entriesById = new Map()
  for (const entry of manifest.sessions) {
    if (!entry || typeof entry.sessionId !== 'string') throw syncError('INVALID_BUNDLE', 'manifest.sessions entries need sessionId')
    if (entriesById.has(entry.sessionId)) throw syncError('INVALID_BUNDLE', `duplicate session in manifest.sessions: ${entry.sessionId}`)
    if (!eventsById.has(entry.sessionId)) throw syncError('INVALID_BUNDLE', `manifest session ${entry.sessionId} has no events in bundle.sessions`)
    entriesById.set(entry.sessionId, entry)
  }
  if (entriesById.size !== eventsById.size) throw syncError('INVALID_BUNDLE', 'bundle.sessions contains sessions not listed in manifest.sessions')
  const rootSessionId = manifest.rootSessionId
  if (typeof rootSessionId !== 'string' || !entriesById.has(rootSessionId)) {
    throw syncError('INVALID_BUNDLE', 'bundle.manifest.rootSessionId is not listed in manifest.sessions')
  }
  return { manifest, entriesById, eventsById, rootSessionId }
}

/** Normalise the header-like fields that participate in sync comparisons. */
export function normalizeBundleMeta(entry) {
  return {
    parentSessionId: entry.parentSessionId ?? null,
    origin: entry.origin ?? null,
    delegationDepth: entry.delegationDepth ?? 0,
    agentPreset: entry.agentPreset ?? null,
    createdAt: entry.createdAt ?? null,
    cwd: entry.cwd ?? null,
  }
}

/**
 * Plan how a whole archived unit (root + all descendants) relates to an
 * incoming remote bundle.
 *
 * - null local        -> {action:'import'}
 * - identical         -> {action:'noop'}
 * - remote strictly ahead on some session(s), behind or equal on others,
 *   all local sessions known remotely, no parent/metadata changes, every new
 *   remote session anchored to a locally known ancestor
 *                     -> {action:'fast-forward', sessions:[{sessionId, action:'append'|'add', appendEvents, commonLength}]}
 * - remote strictly behind on every session (older copy)
 *                     -> {action:'noop', stale:true}
 * - any divergence, missing local session, parent/metadata change, new root
 *   or unknown ancestor chain
 *                     -> {action:'diverged', branches:[{sessionId, atSeq, reason}]}
 *
 * @param {object|null} localBundleOrNull decoded bundle or null when nothing is archived yet
 * @param {object} remoteBundle decoded bundle
 */
export function planBundleSync(localBundleOrNull, remoteBundle) {
  const remote = indexBundle(remoteBundle)
  if (localBundleOrNull === null || localBundleOrNull === undefined) return { action: 'import' }
  const local = indexBundle(localBundleOrNull)

  const branches = []
  if (local.rootSessionId !== remote.rootSessionId) {
    branches.push({ sessionId: local.rootSessionId, atSeq: 0, reason: 'root-changed' })
  }

  const fastForward = []
  let remoteAdvance = false
  let localAheadAny = false

  for (const [sessionId, localEntry] of local.entriesById) {
    const remoteEntry = remote.entriesById.get(sessionId)
    if (!remoteEntry) {
      branches.push({ sessionId, atSeq: 0, reason: 'missing-in-remote' })
      continue
    }
    const localMeta = normalizeBundleMeta(localEntry)
    const remoteMeta = normalizeBundleMeta(remoteEntry)
    if (localMeta.parentSessionId !== remoteMeta.parentSessionId) {
      branches.push({ sessionId, atSeq: 0, reason: 'parent-changed' })
      continue
    }
    if (canonicalJson(localMeta) !== canonicalJson(remoteMeta)) {
      branches.push({ sessionId, atSeq: 0, reason: 'metadata-changed' })
      continue
    }
    const comparison = compareEvents(local.eventsById.get(sessionId), remote.eventsById.get(sessionId))
    if (comparison.kind === 'identical') continue
    if (comparison.kind === 'diverged') {
      branches.push({ sessionId, atSeq: comparison.atSeq, reason: 'events-diverged' })
      continue
    }
    if (comparison.kind === 'localAhead') {
      localAheadAny = true
      continue
    }
    // remoteAhead
    remoteAdvance = true
    fastForward.push({
      sessionId,
      action: 'append',
      appendEvents: comparison.appendEvents,
      commonLength: comparison.commonLength,
    })
  }

  for (const [sessionId, remoteEntry] of remote.entriesById) {
    if (local.entriesById.has(sessionId)) continue
    const parent = remoteEntry.parentSessionId ?? null
    if (parent === null) {
      branches.push({ sessionId, atSeq: 0, reason: 'new-root' })
      continue
    }
    // A new remote session is only accepted when its parent chain reaches a
    // session the local archive already knows (and is anchored in the bundle).
    let cursor = parent
    let anchored = false
    const seen = new Set([sessionId])
    while (typeof cursor === 'string' && !seen.has(cursor)) {
      if (local.entriesById.has(cursor)) {
        anchored = true
        break
      }
      seen.add(cursor)
      const parentEntry = remote.entriesById.get(cursor)
      if (!parentEntry) break
      cursor = parentEntry.parentSessionId ?? null
    }
    if (!anchored) {
      branches.push({ sessionId, atSeq: 0, reason: 'unknown-ancestor' })
      continue
    }
    remoteAdvance = true
    fastForward.push({
      sessionId,
      action: 'add',
      appendEvents: remote.eventsById.get(sessionId).slice(),
      commonLength: 0,
    })
  }

  if (branches.length > 0) return { action: 'diverged', branches }
  if (!remoteAdvance) {
    return localAheadAny ? { action: 'noop', stale: true } : { action: 'noop' }
  }
  return { action: 'fast-forward', sessions: fastForward }
}

/**
 * Content digest of a bundle, independent of bundleId / timestamps / JSON
 * formatting: covers root, every session's header metadata plus event hashes,
 * and declared attachment digests. Branches are keyed by this digest so that
 * importing the same content twice is idempotent.
 */
export function bundleContentDigest(bundle) {
  const index = indexBundle(bundle)
  const sessionParts = [...index.entriesById.values()]
    .map((entry) => {
      const meta = normalizeBundleMeta(entry)
      return {
        sessionId: entry.sessionId,
        ...meta,
        eventHashes: eventHashList(index.eventsById.get(entry.sessionId)),
      }
    })
    .sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0))
  const attachmentParts = (Array.isArray(bundle.manifest.attachments) ? bundle.manifest.attachments : [])
    .map((attachment) => ({ attachmentId: attachment.attachmentId, sha256: attachment.sha256, bytes: attachment.bytes }))
    .sort((a, b) => (a.attachmentId < b.attachmentId ? -1 : a.attachmentId > b.attachmentId ? 1 : 0))
  return hashText(canonicalJson({ rootSessionId: bundle.manifest.rootSessionId, sessions: sessionParts, attachments: attachmentParts }))
}
