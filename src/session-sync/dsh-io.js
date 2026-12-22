import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  BUNDLE_SCHEMA,
  SESSION_FORMAT,
  collectAttachmentRefs,
  digestFromAttachmentId,
  hashEvent,
  writeBundle,
} from './bundle.js'
import { normalizeBundleMeta } from './compare.js'
import {
  assertSessionId,
  canonicalJson,
  cloneJson,
  isoNow,
  newUuid,
  syncError,
  pathExists,
} from './util.js'

/**
 * DSH boundary: reads DSH sessions through the injected `sessionPersistence`
 * and `attachments` services and writes new sessions only through
 * `sessionData.create`. No DSH storage files are touched directly and no DSH
 * package is imported.
 */

function headerMeta(header) {
  return normalizeBundleMeta({
    parentSessionId: header.parentSession ?? null,
    origin: header.origin ?? null,
    delegationDepth: header.delegationDepth ?? 0,
    agentPreset: header.agentPreset ?? null,
    createdAt: header.createdAt ?? null,
    cwd: header.cwd ?? null,
  })
}

function normalizeHeader(header) {
  return {
    ...header,
    parentSession: header.parentSession ?? null,
    origin: header.origin ?? null,
    delegationDepth: header.delegationDepth ?? 0,
    agentPreset: header.agentPreset ?? null,
    createdAt: header.createdAt ?? null,
    cwd: header.cwd ?? null,
  }
}

function assertEvents(sessionId, events) {
  if (!Array.isArray(events)) throw syncError('SESSION_READ_FAILED', `session ${sessionId}: read() returned no events array`, { sessionId })
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw syncError('INVALID_EVENT', `session ${sessionId}: event ${i} is not a plain object`, { sessionId, atSeq: i })
    }
    if (event.seq !== i) {
      throw syncError('EVENT_SEQ_MISMATCH', `session ${sessionId}: event seq gap at ${i} (found ${String(event.seq)})`, { sessionId, atSeq: i, seq: event.seq })
    }
  }
}

/**
 * Collect a session and all of its descendants from the persistence service.
 * Reads one snapshot per session through open(id, 'read') / read(0) / close().
 *
 * @param {object} persistence DSH sessionPersistence service (`list`, `open`)
 * @param {string} rootId the session at the top of the unit
 * @returns {Promise<{rootId: string, sessions: Array<{header: object, events: object[]}>}>}
 */
export async function collectSessionGraph(persistence, rootId) {
  assertSessionId(rootId, 'rootId')
  if (!persistence || typeof persistence.list !== 'function' || typeof persistence.open !== 'function') {
    throw syncError('PERSISTENCE_UNAVAILABLE', 'sessionPersistence service with list() and open() is required')
  }
  const listed = await persistence.list()
  if (!Array.isArray(listed)) throw syncError('PERSISTENCE_INVALID', 'sessionPersistence.list() must return an array')

  const snapshots = new Map()
  for (const snapshot of listed) {
    const header = snapshot?.header
    if (!header || typeof header.id !== 'string') continue
    snapshots.set(header.id, snapshot)
  }
  if (!snapshots.has(rootId)) {
    throw syncError('SESSION_NOT_FOUND', `session not found in persistence: ${rootId}`, { rootId })
  }

  const children = new Map()
  for (const [id, snapshot] of snapshots) {
    const parent = snapshot.header.parentSession ?? null
    if (typeof parent === 'string' && parent.length > 0 && parent !== id && snapshots.has(parent)) {
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(id)
    }
  }
  const byCreation = (a, b) => {
    const left = snapshots.get(a).header.createdAt ?? ''
    const right = snapshots.get(b).header.createdAt ?? ''
    if (left < right) return -1
    if (left > right) return 1
    return a < b ? -1 : a > b ? 1 : 0
  }

  const ordered = []
  const visited = new Set()
  const visit = (id) => {
    if (visited.has(id)) return
    visited.add(id)
    ordered.push(id)
    for (const child of (children.get(id) ?? []).sort(byCreation)) visit(child)
  }
  visit(rootId)

  const sessions = []
  for (const id of ordered) {
    let handle
    let rawEvents
    try {
      handle = await persistence.open(id, 'read')
      if (!handle || typeof handle.read !== 'function') {
        throw syncError('SESSION_OPEN_FAILED', `sessionPersistence.open(${id}, 'read') returned no readable handle`, { sessionId: id })
      }
      const result = await handle.read(0)
      rawEvents = result && typeof result === 'object' && !Array.isArray(result) && Array.isArray(result.events) ? result.events : result
      assertEvents(id, rawEvents)
    } finally {
      if (handle && typeof handle.close === 'function') {
        await handle.close()
      }
    }
    const header = normalizeHeader({ ...snapshots.get(id).header, id })
    sessions.push({ header, events: cloneJson(rawEvents) })
  }
  return { rootId, sessions }
}

function graphSignature(graph) {
  return graph.sessions.map((session) => ({
    id: session.header.id,
    meta: headerMeta(session.header),
    lastSeq: session.events.length === 0 ? -1 : session.events[session.events.length - 1].seq,
    hashes: session.events.map((event) => hashEvent(event)),
  }))
}

function normalizeLiveIds(liveIds) {
  if (liveIds instanceof Set) return liveIds
  if (Array.isArray(liveIds)) return new Set(liveIds)
  return new Set()
}

function assertNoLiveSessions(graph, liveIds) {
  for (const session of graph.sessions) {
    if (liveIds.has(session.header.id)) {
      throw syncError('SESSION_ACTIVE', `session is active and cannot be exported: ${session.header.id}`, { sessionId: session.header.id, rootId: graph.rootId })
    }
  }
}

function resolveHostPath(attachments, ref) {
  if (!attachments || typeof attachments !== 'object') return null
  const primary = ref.kind === 'image' ? 'imageHostPath' : 'fileHostPath'
  const secondary = ref.kind === 'image' ? 'fileHostPath' : 'imageHostPath'
  for (const method of [primary, secondary]) {
    if (typeof attachments[method] !== 'function') continue
    try {
      const hostPath = attachments[method](ref.attachment)
      if (typeof hostPath === 'string' && hostPath.length > 0) return hostPath
    } catch {
      // A missing resolver is handled by trying the other method / reporting missing.
    }
  }
  return null
}

async function isReadableFile(file) {
  try {
    const stat = await fsp.stat(file)
    return stat.isFile()
  } catch {
    return false
  }
}

/**
 * Export a DSH session unit (root + all descendants) into a bundle directory.
 *
 * Safety: refuses when the root or any descendant is in `liveIds`
 * (SESSION_ACTIVE); reads the graph twice and refuses to export unless both
 * reads agree on ids, metadata, event hashes and lastSeq
 * (SESSION_NOT_QUIESCENT); refuses when a referenced attachment cannot be
 * resolved (ATTACHMENT_MISSING with `missing: attachmentId[]`). The bundle is
 * staged in a temp directory and renamed into place; attachment files are
 * streamed with copyFile and verified by size + sha256.
 *
 * @param {object} options
 * @returns {Promise<{bundleDir: string, manifest: object}>}
 */
export async function exportRootToBundle(options) {
  const {
    persistence,
    attachments = null,
    rootId,
    destDir,
    sourceDeviceId = null,
    sourceProjectKey = null,
    sourceRootCwd = null,
    dshVersion = null,
    appVersion = null,
    includeAttachments = true,
    liveIds = new Set(),
    now,
    settleMs = 25,
    revision = 1,
    baseRevision = 0,
  } = options ?? {}
  if (typeof destDir !== 'string' || destDir.length === 0) throw syncError('INVALID_DESTINATION', 'destDir is required')
  const destAbs = path.resolve(destDir)
  if (await pathExists(destAbs)) {
    throw syncError('BUNDLE_DEST_EXISTS', `bundle destination already exists: ${destAbs}`, { dir: destAbs })
  }
  const live = normalizeLiveIds(liveIds)

  const first = await collectSessionGraph(persistence, rootId)
  assertNoLiveSessions(first, live)
  if (typeof settleMs === 'number' && settleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, settleMs))
  }
  const second = await collectSessionGraph(persistence, rootId)
  assertNoLiveSessions(second, live)
  if (canonicalJson(graphSignature(first)) !== canonicalJson(graphSignature(second))) {
    throw syncError('SESSION_NOT_QUIESCENT', `session unit changed while being exported: ${rootId}`, { rootId })
  }

  const attachmentEntries = []
  const attachmentIds = new Set()
  const attachmentsData = new Map()
  const missing = []

  for (const session of second.sessions) {
    if (!includeAttachments) continue
    const refs = collectAttachmentRefs(session.events)
    for (const ref of refs) {
      if (attachmentIds.has(ref.attachmentId)) continue
      const digest = digestFromAttachmentId(ref.attachmentId)
      const hostPath = resolveHostPath(attachments, ref)
      if (!hostPath || !(await isReadableFile(hostPath))) {
        if (!missing.includes(ref.attachmentId)) missing.push(ref.attachmentId)
        continue
      }
      attachmentIds.add(ref.attachmentId)
      attachmentEntries.push({ attachmentId: ref.attachmentId, sha256: digest, bytes: ref.bytes, name: ref.name ?? null, kind: ref.kind })
      attachmentsData.set(ref.attachmentId, { path: hostPath })
    }
  }
  if (missing.length > 0) {
    throw syncError('ATTACHMENT_MISSING', `referenced attachments are unavailable: ${missing.join(', ')}`, { missing, rootId })
  }

  const rootHeader = second.sessions.find((session) => session.header.id === rootId)?.header
  const manifest = {
    schema: BUNDLE_SCHEMA,
    bundleId: newUuid(),
    sourceDeviceId: sourceDeviceId ?? null,
    revision,
    appVersion: appVersion ?? null,
    dshVersion: dshVersion ?? null,
    sessionFormat: SESSION_FORMAT,
    rootSessionId: rootId,
    sourceProjectKey: sourceProjectKey ?? null,
    sourceRootCwd: sourceRootCwd ?? rootHeader?.cwd ?? null,
    sessions: second.sessions.map((session) => {
      const meta = headerMeta(session.header)
      const refs = includeAttachments ? collectAttachmentRefs(session.events) : []
      const attachedIds = []
      for (const ref of refs) {
        if (attachmentIds.has(ref.attachmentId) && !attachedIds.includes(ref.attachmentId)) attachedIds.push(ref.attachmentId)
      }
      return {
        sessionId: session.header.id,
        parentSessionId: meta.parentSessionId,
        origin: meta.origin,
        delegationDepth: meta.delegationDepth,
        agentPreset: meta.agentPreset,
        createdAt: meta.createdAt,
        cwd: meta.cwd,
        attachments: attachedIds,
      }
    }),
    attachments: attachmentEntries,
    createdAt: isoNow(now),
    baseRevision,
  }

  const { manifest: written } = await writeBundle(destAbs, {
    manifest,
    sessions: second.sessions.map((session) => ({ sessionId: session.header.id, events: session.events })),
    attachmentsData,
  })
  return { bundleDir: destAbs, manifest: written }
}

async function createWithFallback(sessionData, sessionId, meta, seed) {
  try {
    return await sessionData.create(sessionId, meta, { seed })
  } catch (error) {
    const signatureIssue = error instanceof TypeError || error?.code === 'ERR_INVALID_ARG_TYPE'
    if (!signatureIssue) throw error
    // Tolerate a two-argument service shape: (id, {cwd, agentPreset, createdAt, seed}).
    return await sessionData.create(sessionId, { ...meta, seed })
  }
}

/**
 * Create a brand-new DSH session seeded with `events` through the public
 * sessionData service. Events are passed through unchanged (deep-copied plain
 * JSON), the header comes from `meta`, and the handle is flushed and closed.
 *
 * @param {object} options
 * @param {object} options.sessionData DSH sessionData service exposing create()
 * @param {object[]} options.events seed events
 * @param {string} options.targetCwd cwd for the new session (replaces the source cwd)
 * @param {string|null} [options.agentPreset]
 * @param {string} [options.createdAt] ISO timestamp
 * @param {string} [options.sessionId] explicit id; defaults to session-<uuid>
 * @returns {Promise<{forkSessionId: string, sessionId: string, meta: object}>}
 */
export async function createSeededDshSession(options) {
  const { sessionData, events, targetCwd, agentPreset = null, createdAt, now, sessionId } = options ?? {}
  if (!sessionData || typeof sessionData.create !== 'function') {
    throw syncError('SESSION_DATA_UNAVAILABLE', 'sessionData service with create() is required')
  }
  if (typeof targetCwd !== 'string' || targetCwd.length === 0) {
    throw syncError('INVALID_CWD', 'targetCwd must be a non-empty string')
  }
  if (!Array.isArray(events)) throw syncError('INVALID_EVENTS', 'events must be an array')
  const parsed = typeof createdAt === 'number' && Number.isFinite(createdAt)
    ? createdAt
    : (typeof createdAt === 'string' && Number.isFinite(Date.parse(createdAt)) ? Date.parse(createdAt) : Date.now())
  const at = Number.isFinite(Number(now)) ? Number(now) : parsed
  const newId = sessionId ?? `session-${newUuid()}`
  assertSessionId(newId, 'sessionId')
  const meta = { cwd: targetCwd, agentPreset: agentPreset ?? null, createdAt: at }
  const seed = cloneJson(events)

  let handle
  try {
    handle = await createWithFallback(sessionData, newId, meta, seed)
  } catch (error) {
    if (error?.code === 'SESSION_CREATE_FAILED') throw error
    throw syncError('SESSION_CREATE_FAILED', `failed to create seeded DSH session: ${error?.message ?? error}`, { cause: error, sessionId: newId })
  }
  if (handle && (typeof handle.flush === 'function' || typeof handle.close === 'function')) {
    try {
      if (typeof handle.flush === 'function') await handle.flush()
    } finally {
      if (typeof handle.close === 'function') await handle.close()
    }
  }
  return { forkSessionId: newId, sessionId: newId, meta }
}

/**
 * Convenience wrapper for endpoints: take over a session into the local DSH
 * by creating a new `session-<uuid>` seeded with `events` at `targetCwd`.
 * The archive bookkeeping version is takeoverArchived() in archive.js.
 *
 * @returns {Promise<{ok: true, forkSessionId: string}>}
 */
export async function takeoverFromDsh(options) {
  const { sessionData, rootId, events, targetCwd, agentPreset = null, now } = options ?? {}
  if (rootId !== undefined && rootId !== null) assertSessionId(rootId, 'rootId')
  const { forkSessionId } = await createSeededDshSession({
    sessionData,
    events,
    targetCwd,
    agentPreset,
    now,
    createdAt: isoNow(now),
  })
  return { ok: true, forkSessionId }
}
