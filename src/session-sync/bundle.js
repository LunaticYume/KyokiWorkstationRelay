import fsp from 'node:fs/promises'
import path from 'node:path'
import { hashBuffer, hashFile, hashText } from '../hash.js'
import {
  BUNDLE_SCHEMA,
  HEX64_RE,
  SESSION_FORMAT,
  assertSessionId,
  canonicalJson,
  isPathInside,
  pathExists,
  randomId,
  removeDir,
  resolveInside,
  syncError,
} from './util.js'

/**
 * Session bundle format (kyoki.session-bundle/v1).
 *
 * On disk a bundle is a directory:
 *   manifest.json
 *   sessions/<sessionId>/events.jsonl   one canonical-JSON event per line
 *   sessions/<sessionId>/index.jsonl    one {seq, eventHash, byteOffset, byteLength} per event
 *   attachments/objects/<2hex>/<sha256>
 *
 * Hashes:
 *   eventHash    sha256 of the canonical JSON of one event
 *   eventsSha256 sha256 of the whole events.jsonl file
 *   indexSha256  sha256 of the whole index.jsonl file
 *
 * A bundle is never written into DSH storage; DSH's own v4 zstd log stays owned by DSH.
 */

export { BUNDLE_SCHEMA, SESSION_FORMAT }

/** sha256 of the canonical JSON serialisation of a single event. */
export function hashEvent(event) {
  return hashText(canonicalJson(event))
}

/** Extract the sha256 digest from an `sha256:<hex>` attachment id. */
export function digestFromAttachmentId(attachmentId) {
  if (typeof attachmentId !== 'string') {
    throw syncError('INVALID_ATTACHMENT_ID', `invalid attachmentId: ${String(attachmentId)}`, { attachmentId })
  }
  const match = /^sha256:([0-9a-f]{64})$/.exec(attachmentId)
  if (!match) {
    throw syncError('INVALID_ATTACHMENT_ID', `attachmentId must look like sha256:<64 hex>: ${attachmentId}`, { attachmentId })
  }
  return match[1]
}

/**
 * Walk plain JSON and collect attachment-bearing objects: any object carrying
 * `attachmentId` (string) and `bytes` (number). Image blocks also carry
 * `mediaType`, file blocks carry `name`. Deduplicated by attachmentId.
 *
 * @returns {Array<{attachment: object, attachmentId: string, bytes: number, kind: 'image'|'file', name: string|null}>}
 */
export function collectAttachmentRefs(events) {
  const refs = []
  const seen = new Set()
  const visit = (value, stack, hint = null) => {
    if (!value || typeof value !== 'object') return
    if (stack.has(value)) return
    stack.add(value)
    try {
      if (Array.isArray(value)) {
        for (const item of value) visit(item, stack, hint)
        return
      }
      if (typeof value.attachmentId === 'string' && typeof value.bytes === 'number' && Number.isFinite(value.bytes)) {
        if (!seen.has(value.attachmentId)) {
          seen.add(value.attachmentId)
          // mediaType marks image attachments; the enclosing block type is a fallback hint.
          const kind = typeof value.mediaType === 'string' || hint === 'image' ? 'image' : 'file'
          refs.push({
            attachment: value,
            attachmentId: value.attachmentId,
            bytes: value.bytes,
            kind,
            name: typeof value.name === 'string' ? value.name : null,
          })
        }
      }
      const blockKind = value.type === 'image' || value.type === 'file' ? value.type : null
      for (const key of Object.keys(value)) {
        const nextHint = key === 'attachment' && blockKind ? blockKind : hint
        visit(value[key], stack, nextHint)
      }
    } finally {
      stack.delete(value)
    }
  }
  for (const event of Array.isArray(events) ? events : []) visit(event, new Set())
  return refs
}

/** Validate and normalise one manifest.attachments entry. */
export function validateAttachmentEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw syncError('INVALID_MANIFEST', 'attachment entry must be an object')
  }
  const digest = digestFromAttachmentId(entry.attachmentId)
  if (entry.sha256 !== digest) {
    throw syncError('INVALID_MANIFEST', `attachment ${String(entry.attachmentId)}: sha256 does not match attachmentId`, { attachmentId: entry.attachmentId })
  }
  if (!Number.isInteger(entry.bytes) || entry.bytes < 0) {
    throw syncError('INVALID_MANIFEST', `attachment ${entry.attachmentId}: bytes must be a non-negative integer`, { attachmentId: entry.attachmentId })
  }
  if (entry.kind !== 'image' && entry.kind !== 'file') {
    throw syncError('INVALID_MANIFEST', `attachment ${entry.attachmentId}: kind must be image or file`, { attachmentId: entry.attachmentId })
  }
  const name = entry.name ?? null
  if (name !== null && typeof name !== 'string') {
    throw syncError('INVALID_MANIFEST', `attachment ${entry.attachmentId}: name must be a string or null`, { attachmentId: entry.attachmentId })
  }
  return { attachmentId: entry.attachmentId, sha256: digest, bytes: entry.bytes, name, kind: entry.kind }
}

function checkManifestHeader(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw syncError('INVALID_MANIFEST', 'manifest must be an object')
  }
  if (manifest.schema !== BUNDLE_SCHEMA) {
    throw syncError('UNSUPPORTED_BUNDLE_SCHEMA', `unsupported bundle schema: ${String(manifest.schema)}`, { schema: manifest.schema })
  }
  if (manifest.sessionFormat !== SESSION_FORMAT) {
    throw syncError('UNSUPPORTED_SESSION_FORMAT', `unsupported sessionFormat: ${String(manifest.sessionFormat)}`, { sessionFormat: manifest.sessionFormat })
  }
  if (typeof manifest.bundleId !== 'string' || manifest.bundleId.length === 0) {
    throw syncError('INVALID_MANIFEST', 'manifest.bundleId must be a non-empty string')
  }
  assertSessionId(manifest.rootSessionId, 'rootSessionId')
  if (manifest.revision !== undefined && (!Number.isInteger(manifest.revision) || manifest.revision < 0)) {
    throw syncError('INVALID_MANIFEST', 'manifest.revision must be a non-negative integer')
  }
  if (manifest.baseRevision !== undefined && (!Number.isInteger(manifest.baseRevision) || manifest.baseRevision < 0)) {
    throw syncError('INVALID_MANIFEST', 'manifest.baseRevision must be a non-negative integer')
  }
}

/** Validate one manifest.sessions entry and normalise its optional header fields. */
export function normalizeSessionMeta(entry) {
  assertSessionId(entry.sessionId, 'sessionId')
  const parentSessionId = entry.parentSessionId ?? null
  if (parentSessionId !== null) assertSessionId(parentSessionId, 'parentSessionId')
  const origin = entry.origin ?? null
  if (origin !== null && typeof origin !== 'string') {
    throw syncError('INVALID_MANIFEST', `session ${entry.sessionId}: origin must be a string or null`)
  }
  const agentPreset = entry.agentPreset ?? null
  if (agentPreset !== null && typeof agentPreset !== 'string') {
    throw syncError('INVALID_MANIFEST', `session ${entry.sessionId}: agentPreset must be a string or null`)
  }
  const cwd = entry.cwd ?? null
  if (cwd !== null && typeof cwd !== 'string') {
    throw syncError('INVALID_MANIFEST', `session ${entry.sessionId}: cwd must be a string or null`)
  }
  const createdAt = entry.createdAt ?? null
  if (createdAt !== null && typeof createdAt !== 'string' && typeof createdAt !== 'number') {
    throw syncError('INVALID_MANIFEST', `session ${entry.sessionId}: createdAt must be a string, number or null`)
  }
  const delegationDepth = entry.delegationDepth ?? 0
  if (!Number.isInteger(delegationDepth) || delegationDepth < 0) {
    throw syncError('INVALID_MANIFEST', `session ${entry.sessionId}: delegationDepth must be a non-negative integer`)
  }
  return { parentSessionId, origin, delegationDepth, agentPreset, createdAt, cwd }
}

/** Root must be present; every other session must reach the root through in-bundle parents. */
function validateSessionTree(manifest) {
  const ids = new Set(manifest.sessions.map((entry) => entry.sessionId))
  const byId = new Map(manifest.sessions.map((entry) => [entry.sessionId, entry]))
  if (!ids.has(manifest.rootSessionId)) {
    throw syncError('ROOT_SESSION_MISSING', `rootSessionId ${manifest.rootSessionId} is not listed in manifest.sessions`)
  }
  const root = byId.get(manifest.rootSessionId)
  if (root.parentSessionId !== null && ids.has(root.parentSessionId)) {
    throw syncError('PARENT_CYCLE', `root session ${root.sessionId} has its parent inside the bundle`)
  }
  for (const entry of manifest.sessions) {
    if (entry.sessionId === manifest.rootSessionId) continue
    if (entry.parentSessionId === null) {
      throw syncError('PARENT_MISSING', `session ${entry.sessionId} has no parentSessionId`)
    }
    if (!ids.has(entry.parentSessionId)) {
      throw syncError('PARENT_MISSING', `session ${entry.sessionId} references parent ${entry.parentSessionId} which is not in the bundle`, { sessionId: entry.sessionId, parentSessionId: entry.parentSessionId })
    }
  }
  for (const entry of manifest.sessions) {
    const seen = new Set()
    let cursor = entry
    while (cursor && cursor.sessionId !== manifest.rootSessionId) {
      if (seen.has(cursor.sessionId)) {
        throw syncError('PARENT_CYCLE', `parent chain of session ${entry.sessionId} contains a cycle`)
      }
      seen.add(cursor.sessionId)
      cursor = cursor.parentSessionId === null ? null : byId.get(cursor.parentSessionId) ?? null
    }
    if (cursor === null) {
      throw syncError('PARENT_MISSING', `parent chain of session ${entry.sessionId} does not reach root ${manifest.rootSessionId}`)
    }
  }
}

function buildSessionBuffers(events, sessionId) {
  if (!Array.isArray(events)) throw syncError('INVALID_BUNDLE', `session ${sessionId}: events must be an array`)
  const lineBuffers = []
  const indexBuffers = []
  const hashes = []
  let offset = 0
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw syncError('INVALID_EVENT', `session ${sessionId}: event ${i} must be a plain object`, { sessionId, atSeq: i })
    }
    if (event.seq !== i) {
      throw syncError('EVENT_SEQ_MISMATCH', `session ${sessionId}: event at index ${i} has seq ${String(event.seq)}`, { sessionId, atSeq: i, seq: event.seq })
    }
    const canonical = canonicalJson(event)
    const line = Buffer.from(`${canonical}\n`, 'utf8')
    const eventHash = hashText(canonical)
    const indexLine = Buffer.from(`${JSON.stringify({ seq: i, eventHash, byteOffset: offset, byteLength: line.length })}\n`, 'utf8')
    lineBuffers.push(line)
    indexBuffers.push(indexLine)
    hashes.push(eventHash)
    offset += line.length
  }
  return {
    eventsBuffer: Buffer.concat(lineBuffers),
    indexBuffer: Buffer.concat(indexBuffers),
    hashes,
    eventCount: events.length,
    lastSeq: events.length === 0 ? -1 : events.length - 1,
  }
}

/** Derive manifest.attachments from events when the caller did not supply one. */
function deriveDeclaredAttachments(sessions) {
  const byId = new Map()
  for (const session of sessions) {
    for (const ref of collectAttachmentRefs(session.events)) {
      if (byId.has(ref.attachmentId)) continue
      const digest = digestFromAttachmentId(ref.attachmentId)
      const declared = { attachmentId: ref.attachmentId, sha256: digest, bytes: ref.bytes, name: ref.name ?? null, kind: ref.kind }
      byId.set(ref.attachmentId, validateAttachmentEntry(declared))
    }
  }
  return [...byId.values()]
}

function lookupAttachmentSource(attachmentsData, attachmentId) {
  if (!attachmentsData) return null
  if (attachmentsData instanceof Map) return attachmentsData.get(attachmentId) ?? null
  if (typeof attachmentsData === 'object' && Object.prototype.hasOwnProperty.call(attachmentsData, attachmentId)) {
    return attachmentsData[attachmentId] ?? null
  }
  return null
}

/**
 * Validate a bundle in memory and compute the canonical manifest, file buffers
 * and per-session attachment lists. With `strict`, hashes/counts already present
 * in the manifest must match the recomputed values (used before importing).
 */
function buildBundle(bundle, { strict = false } = {}) {
  const manifestIn = bundle?.manifest
  const sessionsIn = bundle?.sessions
  if (!manifestIn || typeof manifestIn !== 'object' || Array.isArray(manifestIn)) {
    throw syncError('INVALID_MANIFEST', 'bundle.manifest is required')
  }
  checkManifestHeader(manifestIn)
  if (!Array.isArray(manifestIn.sessions) || manifestIn.sessions.length === 0) {
    throw syncError('INVALID_MANIFEST', 'manifest.sessions must be a non-empty array')
  }
  if (!Array.isArray(sessionsIn)) throw syncError('INVALID_BUNDLE', 'bundle.sessions must be an array')

  const eventsById = new Map()
  for (const session of sessionsIn) {
    if (!session || typeof session !== 'object') throw syncError('INVALID_BUNDLE', 'bundle.sessions entries must be objects')
    assertSessionId(session.sessionId, 'sessionId')
    if (eventsById.has(session.sessionId)) throw syncError('DUPLICATE_SESSION', `duplicate session in bundle.sessions: ${session.sessionId}`)
    if (!Array.isArray(session.events)) throw syncError('INVALID_BUNDLE', `session ${session.sessionId}: events must be an array`)
    eventsById.set(session.sessionId, session.events)
  }

  const entryById = new Map()
  for (const entry of manifestIn.sessions) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw syncError('INVALID_MANIFEST', 'manifest.sessions entries must be objects')
    assertSessionId(entry.sessionId, 'sessionId')
    if (entryById.has(entry.sessionId)) throw syncError('DUPLICATE_SESSION', `duplicate session in manifest.sessions: ${entry.sessionId}`)
    entryById.set(entry.sessionId, entry)
  }
  if (entryById.size !== eventsById.size) {
    throw syncError('INVALID_MANIFEST', 'manifest.sessions and bundle.sessions list different sessions')
  }
  for (const id of eventsById.keys()) {
    if (!entryById.has(id)) throw syncError('INVALID_MANIFEST', `bundle.sessions contains ${id} which is not listed in manifest.sessions`)
  }

  // Declared attachments: authoritative when provided, derived from refs otherwise.
  let declared
  if (Array.isArray(manifestIn.attachments)) {
    declared = manifestIn.attachments.map((entry) => validateAttachmentEntry(entry))
  } else {
    declared = deriveDeclaredAttachments(sessionsIn)
  }
  const declaredMap = new Map()
  for (const entry of declared) {
    if (declaredMap.has(entry.attachmentId)) throw syncError('DUPLICATE_ATTACHMENT', `duplicate attachment in manifest.attachments: ${entry.attachmentId}`)
    declaredMap.set(entry.attachmentId, entry)
  }

  const files = new Map()
  const outSessions = []
  const outEntries = []
  for (const entryIn of manifestIn.sessions) {
    const sessionId = entryIn.sessionId
    const meta = normalizeSessionMeta(entryIn)
    const events = eventsById.get(sessionId)
    const built = buildSessionBuffers(events, sessionId)
    files.set(sessionId, { eventsBuffer: built.eventsBuffer, indexBuffer: built.indexBuffer })
    const refs = collectAttachmentRefs(events)
    const refIds = new Set(refs.map((ref) => ref.attachmentId))
    for (const ref of refs) {
      const declaredEntry = declaredMap.get(ref.attachmentId)
      if (declaredEntry && declaredEntry.bytes !== ref.bytes) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${ref.attachmentId} declares ${ref.bytes} bytes in events but ${declaredEntry.bytes} in manifest`, { sessionId, attachmentId: ref.attachmentId })
      }
    }
    const sessionAttachmentIds = []
    for (const ref of refs) {
      if (declaredMap.has(ref.attachmentId) && !sessionAttachmentIds.includes(ref.attachmentId)) sessionAttachmentIds.push(ref.attachmentId)
    }
    if (Array.isArray(entryIn.attachments)) {
      if (entryIn.attachments.length !== sessionAttachmentIds.length || new Set(entryIn.attachments).size !== entryIn.attachments.length) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: manifest attachments do not match the attachments referenced by its events`, { sessionId })
      }
      for (const id of entryIn.attachments) {
        if (typeof id !== 'string' || !declaredMap.has(id) || !refIds.has(id)) {
          throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${String(id)} is not declared or not referenced`, { sessionId, attachmentId: id })
        }
      }
    }
    const outEntry = {
      sessionId,
      ...meta,
      eventCount: built.eventCount,
      lastSeq: built.lastSeq,
      eventsSha256: hashBuffer(built.eventsBuffer),
      indexSha256: hashBuffer(built.indexBuffer),
      attachments: sessionAttachmentIds,
    }
    if (strict) {
      if (entryIn.eventCount !== undefined && entryIn.eventCount !== outEntry.eventCount) {
        throw syncError('EVENT_COUNT_MISMATCH', `session ${sessionId}: manifest eventCount ${entryIn.eventCount} != ${outEntry.eventCount}`, { sessionId })
      }
      if (entryIn.lastSeq !== undefined && entryIn.lastSeq !== outEntry.lastSeq) {
        throw syncError('LAST_SEQ_MISMATCH', `session ${sessionId}: manifest lastSeq ${entryIn.lastSeq} != ${outEntry.lastSeq}`, { sessionId })
      }
      if (entryIn.eventsSha256 !== undefined && entryIn.eventsSha256 !== outEntry.eventsSha256) {
        throw syncError('EVENTS_HASH_MISMATCH', `session ${sessionId}: manifest eventsSha256 does not match events`, { sessionId })
      }
      if (entryIn.indexSha256 !== undefined && entryIn.indexSha256 !== outEntry.indexSha256) {
        throw syncError('INDEX_HASH_MISMATCH', `session ${sessionId}: manifest indexSha256 does not match index`, { sessionId })
      }
    }
    outEntries.push(outEntry)
    outSessions.push({ sessionId, events })
  }

  const manifestOut = {
    ...manifestIn,
    schema: BUNDLE_SCHEMA,
    bundleId: manifestIn.bundleId,
    sourceDeviceId: manifestIn.sourceDeviceId ?? null,
    revision: manifestIn.revision ?? 1,
    appVersion: manifestIn.appVersion ?? null,
    dshVersion: manifestIn.dshVersion ?? null,
    sessionFormat: SESSION_FORMAT,
    rootSessionId: manifestIn.rootSessionId,
    sourceProjectKey: manifestIn.sourceProjectKey ?? null,
    sourceRootCwd: manifestIn.sourceRootCwd ?? null,
    sessions: outEntries,
    attachments: declared.map((entry) => declaredMap.get(entry.attachmentId)),
    createdAt: manifestIn.createdAt ?? new Date().toISOString(),
    baseRevision: manifestIn.baseRevision ?? 0,
  }
  validateSessionTree(manifestOut)
  return { manifest: manifestOut, sessions: outSessions, files }
}

/** Validate a bundle in memory and return its canonical `{manifest, sessions}` (hashes recomputed). */
export function normalizeBundle(bundle, options = {}) {
  const { manifest, sessions } = buildBundle(bundle, options)
  return { manifest, sessions }
}

/**
 * Like normalizeBundle with `strict: true`: manifest hashes/counts that are
 * present must match the actual events. Returns the canonical bundle view.
 */
export function assertBundleIntegrity(bundle) {
  const { manifest, sessions } = buildBundle(bundle, { strict: true })
  return { manifest, sessions, attachmentsData: bundle.attachmentsData }
}

async function writeBundleContents(dirAbs, bundle, prepared) {
  const { manifest, sessions, files } = prepared ?? buildBundle(bundle)
  if (sessions.length > 0) await fsp.mkdir(path.join(dirAbs, 'sessions'), { recursive: true })
  for (const session of sessions) {
    const sessionDir = resolveInside(dirAbs, 'sessions', session.sessionId)
    await fsp.mkdir(sessionDir, { recursive: true })
    const file = files.get(session.sessionId)
    await fsp.writeFile(path.join(sessionDir, 'events.jsonl'), file.eventsBuffer)
    await fsp.writeFile(path.join(sessionDir, 'index.jsonl'), file.indexBuffer)
  }

  const missing = []
  for (const attachment of manifest.attachments) {
    if (!lookupAttachmentSource(bundle.attachmentsData, attachment.attachmentId)) missing.push(attachment.attachmentId)
  }
  if (missing.length > 0) {
    throw syncError('ATTACHMENT_MISSING', `attachment data missing for: ${missing.join(', ')}`, { missing })
  }

  for (const attachment of manifest.attachments) {
    const source = lookupAttachmentSource(bundle.attachmentsData, attachment.attachmentId)
    const objectDir = resolveInside(dirAbs, 'attachments', 'objects', attachment.sha256.slice(0, 2))
    const dest = resolveInside(dirAbs, 'attachments', 'objects', attachment.sha256.slice(0, 2), attachment.sha256)
    await fsp.mkdir(objectDir, { recursive: true })
    if (Buffer.isBuffer(source.buffer) || source.buffer instanceof Uint8Array || typeof source.buffer === 'string') {
      await fsp.writeFile(dest, source.buffer)
    } else if (source.buffer !== undefined) {
      throw syncError('ATTACHMENT_SOURCE_INVALID', `attachment ${attachment.attachmentId}: buffer must be a Buffer, Uint8Array or string`, { attachmentId: attachment.attachmentId })
    } else if (typeof source.path === 'string' && source.path.length > 0) {
      try {
        await fsp.copyFile(source.path, dest)
      } catch (error) {
        if (error?.code === 'ENOENT' || error?.code === 'EISDIR' || error?.code === 'ENOTDIR') {
          throw syncError('ATTACHMENT_MISSING', `attachment source file is unavailable: ${attachment.attachmentId}`, { missing: [attachment.attachmentId], attachmentId: attachment.attachmentId, cause: error })
        }
        throw error
      }
    } else {
      throw syncError('ATTACHMENT_SOURCE_INVALID', `attachment ${attachment.attachmentId}: expected {buffer} or {path}`, { attachmentId: attachment.attachmentId })
    }
    const stat = await fsp.stat(dest)
    if (stat.size !== attachment.bytes) {
      throw syncError('ATTACHMENT_SIZE_MISMATCH', `attachment ${attachment.attachmentId}: expected ${attachment.bytes} bytes, got ${stat.size}`, { attachmentId: attachment.attachmentId, expected: attachment.bytes, actual: stat.size })
    }
    const digest = await hashFile(dest)
    if (digest !== attachment.sha256) {
      throw syncError('ATTACHMENT_HASH_MISMATCH', `attachment ${attachment.attachmentId}: content sha256 mismatch`, { attachmentId: attachment.attachmentId, expected: attachment.sha256, actual: digest })
    }
  }

  await fsp.writeFile(path.join(dirAbs, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}

/**
 * Write a bundle to `dir`. By default the bundle is staged in a sibling temp
 * directory and renamed into place, so `dir` either appears complete or not at
 * all. Attachment sources are streamed with copyFile, never buffered whole.
 *
 * @param {string} dir destination directory (must not exist unless `allowExisting`)
 * @param {{manifest: object, sessions: Array<{sessionId: string, events: object[]}>, attachmentsData?: Map<string, {buffer?: Buffer|Uint8Array|string, path?: string}>}} bundle
 * @param {{allowExisting?: boolean}} [options]
 * @returns {Promise<{dir: string, manifest: object}>}
 */
export async function writeBundle(dir, bundle, options = {}) {
  const destAbs = path.resolve(dir)
  const prepared = buildBundle(bundle)
  if (options.allowExisting === true) {
    await fsp.mkdir(destAbs, { recursive: true })
    const manifest = await writeBundleContents(destAbs, bundle, prepared)
    return { dir: destAbs, manifest }
  }
  if (await pathExists(destAbs)) {
    throw syncError('BUNDLE_DEST_EXISTS', `bundle destination already exists: ${destAbs}`, { dir: destAbs })
  }
  const parent = path.dirname(destAbs)
  await fsp.mkdir(parent, { recursive: true })
  const tmp = path.join(parent, `.tmp-bundle-${randomId(6)}`)
  await fsp.mkdir(tmp, { recursive: true })
  try {
    const manifest = await writeBundleContents(tmp, bundle, prepared)
    await fsp.rename(tmp, destAbs)
    return { dir: destAbs, manifest }
  } catch (error) {
    await removeDir(tmp).catch(() => {})
    throw error
  }
}

async function realInside(realRoot, target, missingCode, missingMessage) {
  let real
  try {
    real = await fsp.realpath(target)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw syncError(missingCode, missingMessage, { cause: error })
    }
    throw error
  }
  if (!isPathInside(realRoot, real)) {
    throw syncError('PATH_ESCAPE', `bundle entry escapes the bundle directory: ${path.basename(target)}`)
  }
  return real
}

/**
 * Fully read and verify a bundle directory.
 *
 * Checks: manifest schema/format, session ids and parent tree, seq continuity
 * from 0, event hashes, index offsets/lengths, whole-file eventsSha256 /
 * indexSha256, eventCount / lastSeq, attachment declarations, and every
 * attachment's existence, byte size and sha256.
 *
 * @returns {Promise<{manifest: object, sessions: Array<{sessionId: string, events: object[]}>, attachmentsData: Map<string, {path: string}>}>}
 */
export async function readBundle(dir) {
  const dirAbs = path.resolve(dir)
  let rootStat
  try {
    rootStat = await fsp.stat(dirAbs)
  } catch (error) {
    throw syncError('BUNDLE_NOT_FOUND', `bundle directory not found: ${dirAbs}`, { cause: error })
  }
  if (!rootStat.isDirectory()) throw syncError('BUNDLE_NOT_FOUND', `bundle path is not a directory: ${dirAbs}`)
  const realRoot = await fsp.realpath(dirAbs)

  let manifestText
  try {
    manifestText = await fsp.readFile(path.join(dirAbs, 'manifest.json'), 'utf8')
  } catch (error) {
    throw syncError('MANIFEST_MISSING', 'bundle has no readable manifest.json', { cause: error })
  }
  let manifestRaw
  try {
    manifestRaw = JSON.parse(manifestText)
  } catch (error) {
    throw syncError('MANIFEST_INVALID', 'manifest.json is not valid JSON', { cause: error })
  }
  checkManifestHeader(manifestRaw)
  if (!Array.isArray(manifestRaw.sessions) || manifestRaw.sessions.length === 0) {
    throw syncError('INVALID_MANIFEST', 'manifest.sessions must be a non-empty array')
  }
  if (!Array.isArray(manifestRaw.attachments)) throw syncError('INVALID_MANIFEST', 'manifest.attachments must be an array')

  const declared = []
  const declaredMap = new Map()
  for (const entry of manifestRaw.attachments) {
    const normalized = validateAttachmentEntry(entry)
    if (declaredMap.has(normalized.attachmentId)) {
      throw syncError('DUPLICATE_ATTACHMENT', `duplicate attachment in manifest.attachments: ${normalized.attachmentId}`)
    }
    declaredMap.set(normalized.attachmentId, normalized)
    declared.push(normalized)
  }

  const entries = []
  const entryIds = new Set()
  for (const raw of manifestRaw.sessions) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw syncError('INVALID_MANIFEST', 'manifest.sessions entries must be objects')
    assertSessionId(raw.sessionId, 'sessionId')
    if (entryIds.has(raw.sessionId)) throw syncError('DUPLICATE_SESSION', `duplicate session in manifest.sessions: ${raw.sessionId}`)
    entryIds.add(raw.sessionId)
    const meta = normalizeSessionMeta(raw)
    if (!Number.isInteger(raw.eventCount) || raw.eventCount < 0) {
      throw syncError('INVALID_MANIFEST', `session ${raw.sessionId}: eventCount must be a non-negative integer`)
    }
    if (!Number.isInteger(raw.lastSeq) || raw.lastSeq < -1) {
      throw syncError('INVALID_MANIFEST', `session ${raw.sessionId}: lastSeq must be an integer >= -1`)
    }
    if (typeof raw.eventsSha256 !== 'string' || !HEX64_RE.test(raw.eventsSha256)) {
      throw syncError('INVALID_MANIFEST', `session ${raw.sessionId}: eventsSha256 must be 64 lowercase hex characters`)
    }
    if (typeof raw.indexSha256 !== 'string' || !HEX64_RE.test(raw.indexSha256)) {
      throw syncError('INVALID_MANIFEST', `session ${raw.sessionId}: indexSha256 must be 64 lowercase hex characters`)
    }
    if (!Array.isArray(raw.attachments)) {
      throw syncError('INVALID_MANIFEST', `session ${raw.sessionId}: attachments must be an array`)
    }
    entries.push({ raw, meta })
  }
  validateSessionTree({
    rootSessionId: manifestRaw.rootSessionId,
    sessions: entries.map(({ raw, meta }) => ({ sessionId: raw.sessionId, ...meta })),
  })

  const sessions = []
  for (const { raw, meta } of entries) {
    const sessionId = raw.sessionId
    const sessionDir = resolveInside(dirAbs, 'sessions', sessionId)
    await realInside(realRoot, sessionDir, 'BUNDLE_FILE_MISSING', `session ${sessionId}: session directory is missing`)
    const eventsReal = await realInside(realRoot, path.join(sessionDir, 'events.jsonl'), 'BUNDLE_FILE_MISSING', `session ${sessionId}: events.jsonl is missing`)
    const indexReal = await realInside(realRoot, path.join(sessionDir, 'index.jsonl'), 'BUNDLE_FILE_MISSING', `session ${sessionId}: index.jsonl is missing`)
    const eventsBuf = await fsp.readFile(eventsReal)
    const indexBuf = await fsp.readFile(indexReal)
    if (hashBuffer(eventsBuf) !== raw.eventsSha256) {
      throw syncError('EVENTS_HASH_MISMATCH', `session ${sessionId}: events.jsonl sha256 does not match manifest`, { sessionId })
    }
    if (hashBuffer(indexBuf) !== raw.indexSha256) {
      throw syncError('INDEX_HASH_MISMATCH', `session ${sessionId}: index.jsonl sha256 does not match manifest`, { sessionId })
    }
    const indexText = indexBuf.toString('utf8')
    if (indexBuf.length > 0 && !indexText.endsWith('\n')) {
      throw syncError('INDEX_INVALID', `session ${sessionId}: index.jsonl must end with a newline`, { sessionId })
    }
    const indexLines = indexText.length === 0 ? [] : indexText.slice(0, -1).split('\n')
    if (indexLines.length !== raw.eventCount) {
      throw syncError('EVENT_COUNT_MISMATCH', `session ${sessionId}: manifest eventCount ${raw.eventCount} but index has ${indexLines.length} lines`, { sessionId })
    }
    if (eventsBuf.length > 0 && eventsBuf[eventsBuf.length - 1] !== 0x0a) {
      throw syncError('EVENTS_INVALID', `session ${sessionId}: events.jsonl must end with a newline`, { sessionId })
    }

    const events = []
    let cursor = 0
    for (let i = 0; i < indexLines.length; i++) {
      let indexEntry
      try {
        indexEntry = JSON.parse(indexLines[i])
      } catch (error) {
        throw syncError('INDEX_INVALID', `session ${sessionId}: index line ${i} is not valid JSON`, { sessionId, atSeq: i, cause: error })
      }
      if (!indexEntry || typeof indexEntry !== 'object' || Array.isArray(indexEntry)) {
        throw syncError('INDEX_INVALID', `session ${sessionId}: index line ${i} is not an object`, { sessionId, atSeq: i })
      }
      if (indexEntry.seq !== i) {
        throw syncError('INDEX_SEQ_MISMATCH', `session ${sessionId}: index line ${i} has seq ${String(indexEntry.seq)}`, { sessionId, atSeq: i })
      }
      if (!Number.isInteger(indexEntry.byteOffset) || indexEntry.byteOffset !== cursor) {
        throw syncError('INDEX_OFFSET_MISMATCH', `session ${sessionId}: index line ${i} byteOffset does not match the running offset`, { sessionId, atSeq: i })
      }
      if (!Number.isInteger(indexEntry.byteLength) || indexEntry.byteLength <= 0) {
        throw syncError('INDEX_RANGE_INVALID', `session ${sessionId}: index line ${i} has an invalid byteLength`, { sessionId, atSeq: i })
      }
      if (typeof indexEntry.eventHash !== 'string' || !HEX64_RE.test(indexEntry.eventHash)) {
        throw syncError('INDEX_INVALID', `session ${sessionId}: index line ${i} has an invalid eventHash`, { sessionId, atSeq: i })
      }
      const end = cursor + indexEntry.byteLength
      if (end > eventsBuf.length) {
        throw syncError('INDEX_RANGE_INVALID', `session ${sessionId}: index line ${i} points past the end of events.jsonl`, { sessionId, atSeq: i })
      }
      if (eventsBuf[end - 1] !== 0x0a) {
        throw syncError('INDEX_LINE_BOUNDARY_INVALID', `session ${sessionId}: index line ${i} does not end on a newline`, { sessionId, atSeq: i })
      }
      let event
      try {
        event = JSON.parse(eventsBuf.subarray(cursor, end).toString('utf8'))
      } catch (error) {
        throw syncError('EVENT_INVALID', `session ${sessionId}: event ${i} is not valid JSON`, { sessionId, atSeq: i, cause: error })
      }
      if (!event || typeof event !== 'object' || Array.isArray(event)) {
        throw syncError('EVENT_INVALID', `session ${sessionId}: event ${i} must be a JSON object`, { sessionId, atSeq: i })
      }
      if (event.seq !== i) {
        throw syncError('EVENT_SEQ_MISMATCH', `session ${sessionId}: event seq gap at ${i} (found ${String(event.seq)})`, { sessionId, atSeq: i, seq: event.seq })
      }
      const actualHash = hashEvent(event)
      if (actualHash !== indexEntry.eventHash) {
        throw syncError('EVENT_HASH_MISMATCH', `session ${sessionId}: event ${i} hash does not match its index entry`, { sessionId, atSeq: i })
      }
      events.push(event)
      cursor = end
    }
    if (cursor !== eventsBuf.length) {
      throw syncError('EVENTS_TRAILING_BYTES', `session ${sessionId}: events.jsonl has bytes not covered by index.jsonl`, { sessionId })
    }
    const lastSeq = events.length === 0 ? -1 : events[events.length - 1].seq
    if (lastSeq !== raw.lastSeq) {
      throw syncError('LAST_SEQ_MISMATCH', `session ${sessionId}: manifest lastSeq ${raw.lastSeq} != ${lastSeq}`, { sessionId })
    }

    const refs = collectAttachmentRefs(events)
    const refIds = new Set(refs.map((ref) => ref.attachmentId))
    for (const ref of refs) {
      const declaredEntry = declaredMap.get(ref.attachmentId)
      if (declaredEntry && declaredEntry.bytes !== ref.bytes) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${ref.attachmentId} byte count differs between events and manifest`, { sessionId, attachmentId: ref.attachmentId })
      }
    }
    const listed = []
    const listedSet = new Set()
    for (const id of raw.attachments) {
      if (typeof id !== 'string' || !declaredMap.has(id)) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${String(id)} is not declared in manifest.attachments`, { sessionId, attachmentId: id })
      }
      if (!refIds.has(id)) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${id} is not referenced by the session's events`, { sessionId, attachmentId: id })
      }
      if (listedSet.has(id)) {
        throw syncError('ATTACHMENT_DECLARATION_MISMATCH', `session ${sessionId}: attachment ${id} is listed twice`, { sessionId, attachmentId: id })
      }
      listedSet.add(id)
      listed.push(id)
    }

    sessions.push({
      ...raw,
      ...meta,
      eventCount: raw.eventCount,
      lastSeq,
      eventsSha256: raw.eventsSha256,
      indexSha256: raw.indexSha256,
      attachments: listed,
      events,
    })
  }

  const attachmentsData = new Map()
  for (const attachment of declared) {
    const prefixDir = resolveInside(dirAbs, 'attachments', 'objects', attachment.sha256.slice(0, 2))
    const fileAbs = path.join(prefixDir, attachment.sha256)
    const realFile = await realInside(realRoot, fileAbs, 'ATTACHMENT_MISSING', `attachment ${attachment.attachmentId}: object file is missing`)
    const linkStat = await fsp.lstat(fileAbs)
    const stat = await fsp.stat(realFile)
    if (linkStat.isSymbolicLink() || !stat.isFile()) {
      throw syncError('ATTACHMENT_INVALID', `attachment ${attachment.attachmentId}: object is not a regular file`, { attachmentId: attachment.attachmentId })
    }
    if (stat.size !== attachment.bytes) {
      throw syncError('ATTACHMENT_SIZE_MISMATCH', `attachment ${attachment.attachmentId}: expected ${attachment.bytes} bytes, got ${stat.size}`, { attachmentId: attachment.attachmentId, expected: attachment.bytes, actual: stat.size })
    }
    const digest = await hashFile(realFile)
    if (digest !== attachment.sha256) {
      throw syncError('ATTACHMENT_HASH_MISMATCH', `attachment ${attachment.attachmentId}: content sha256 mismatch`, { attachmentId: attachment.attachmentId, expected: attachment.sha256, actual: digest })
    }
    attachmentsData.set(attachment.attachmentId, { path: realFile })
  }

  const manifest = {
    ...manifestRaw,
    sourceDeviceId: manifestRaw.sourceDeviceId ?? null,
    revision: manifestRaw.revision ?? 1,
    appVersion: manifestRaw.appVersion ?? null,
    dshVersion: manifestRaw.dshVersion ?? null,
    sourceProjectKey: manifestRaw.sourceProjectKey ?? null,
    sourceRootCwd: manifestRaw.sourceRootCwd ?? null,
    createdAt: manifestRaw.createdAt ?? null,
    baseRevision: manifestRaw.baseRevision ?? 0,
    sessions: sessions.map(({ events, ...rest }) => rest),
    attachments: declared,
  }
  return { manifest, sessions, attachmentsData }
}
