import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  collectAttachmentRefs,
  normalizeBundle,
  readBundle,
  writeBundle,
} from './bundle.js'
import {
  bundleContentDigest,
  compareEvents,
  planBundleSync,
} from './compare.js'
import { createSeededDshSession } from './dsh-io.js'
import {
  assertSessionId,
  isoNow,
  isValidSessionId,
  newUuid,
  pathExists,
  randomId,
  readJsonFile,
  removeDir,
  resolveInside,
  syncError,
  writeJsonAtomic,
} from './util.js'

/**
 * Relay read-only archive storage.
 *
 * Layout under <archiveRoot>/:
 *   <rootSessionId>/                 canonical unit: bundle files + origin.json + state.json
 *     branches/<branchId>/           remote bundles that diverged from canonical
 *     branches/... (bundle files)
 *   tmp-<txId>/                      staged unit while a transaction is in flight
 *   backup-<rootSessionId>-<txId>/   previous canonical unit retained after commit (last 2)
 *   journal.json                     single in-flight transaction record
 *
 * Every replacement of a unit directory goes through commitUnit(): stage in a
 * temp dir on the same volume, write the journal, move old -> backup, move
 * staging -> target, mark the journal installed. recoverArchive() rolls back
 * transactions that did not reach 'installed' and finishes cleanup for ones
 * that did. All mutating operations on one archive root are serialized by an
 * in-process lock and run recovery first.
 */

const MAX_BACKUPS_PER_ROOT = 2
const locks = new Map()

function lockKey(rootAbs) {
  return process.platform === 'win32' ? rootAbs.toLowerCase() : rootAbs
}

async function withArchiveLock(rootAbs, fn) {
  const key = lockKey(rootAbs)
  const previous = locks.get(key) ?? Promise.resolve()
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const chained = previous.then(() => gate)
  locks.set(key, chained)
  await previous
  try {
    return await fn()
  } finally {
    release()
    if (locks.get(key) === chained) locks.delete(key)
  }
}

function assertRootId(rootId) {
  assertSessionId(rootId, 'rootId')
  if (rootId.startsWith('tmp-') || rootId.startsWith('backup-') || rootId === 'branches' || rootId === 'journal.json') {
    throw syncError('INVALID_SESSION_ID', `reserved archive directory name: ${rootId}`, { rootId })
  }
  return rootId
}

function isSafeDirName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 240 && /^[A-Za-z0-9._-]+$/.test(name) && name !== '.' && name !== '..'
}

function branchIdFor(bundle) {
  return `b-${bundleContentDigest(bundle).slice(0, 16)}`
}

async function readState(unitDir) {
  const state = await readJsonFile(path.join(unitDir, 'state.json'), 'ARCHIVE_STATE_INVALID', 'state.json')
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw syncError('ARCHIVE_STATE_INVALID', 'state.json must be an object')
  }
  return {
    ...state,
    canonical: state.canonical ?? 'main',
    branches: Array.isArray(state.branches) ? state.branches : [],
    localRevision: Number.isInteger(state.localRevision) ? state.localRevision : 0,
  }
}

async function readOrigin(unitDir) {
  try {
    return await readJsonFile(path.join(unitDir, 'origin.json'), 'ARCHIVE_ORIGIN_INVALID', 'origin.json')
  } catch (error) {
    if (error?.code === 'ARCHIVE_ORIGIN_INVALID' && error.cause?.code === 'ENOENT') return null
    throw error
  }
}

async function cleanupTempDirs(rootAbs) {
  let entries
  try {
    entries = await fsp.readdir(rootAbs, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const cleaned = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('tmp-') || entry.name.startsWith('.tmp-')) {
      await removeDir(path.join(rootAbs, entry.name))
      cleaned.push(entry.name)
    }
  }
  return cleaned
}

async function pruneBackups(rootAbs, rootId, keep = MAX_BACKUPS_PER_ROOT) {
  let entries
  try {
    entries = await fsp.readdir(rootAbs, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  const prefix = `backup-${rootId}-`
  const backups = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => entry.name)
    .sort()
    .reverse()
  for (const name of backups.slice(keep)) {
    await removeDir(path.join(rootAbs, name))
  }
}

async function recoverArchiveUnlocked(rootAbs) {
  const journalFile = path.join(rootAbs, 'journal.json')
  if (!(await pathExists(journalFile))) {
    const cleaned = await cleanupTempDirs(rootAbs)
    return { recovered: cleaned.length > 0, action: cleaned.length > 0 ? 'cleaned-temp' : null, rootSessionId: null }
  }
  const journal = await readJsonFile(journalFile, 'JOURNAL_INVALID', 'journal.json')
  if (!journal || typeof journal !== 'object' || typeof journal.target !== 'string' || !isSafeDirName(journal.target)) {
    throw syncError('JOURNAL_INVALID', 'journal.json has no valid target')
  }
  if (!isSafeDirName(journal.staging) || !journal.staging.startsWith('tmp-')) {
    throw syncError('JOURNAL_INVALID', 'journal.json has no valid staging directory')
  }
  if (journal.backup !== null && journal.backup !== undefined && (!isSafeDirName(journal.backup) || !journal.backup.startsWith('backup-'))) {
    throw syncError('JOURNAL_INVALID', 'journal.json has an invalid backup directory')
  }
  const targetAbs = path.join(rootAbs, journal.target)
  const stagingAbs = path.join(rootAbs, journal.staging)
  const backupAbs = journal.backup ? path.join(rootAbs, journal.backup) : null
  const phase = journal.phase

  if (phase === 'installed') {
    // Committed: the new target is canonical. Only finish cleanup.
    if (!(await pathExists(targetAbs)) && backupAbs && (await pathExists(backupAbs))) {
      await fsp.rename(backupAbs, targetAbs)
    }
    if (await pathExists(stagingAbs)) await removeDir(stagingAbs)
    await fsp.rm(journalFile, { force: true })
    await pruneBackups(rootAbs, journal.target)
    await cleanupTempDirs(rootAbs)
    return { recovered: true, action: 'finalized', rootSessionId: journal.target, target: targetAbs }
  }

  if (phase !== 'prepared' && phase !== 'backed-up') {
    throw syncError('JOURNAL_INVALID', `journal.json has an unknown phase: ${String(phase)}`)
  }

  // Not committed: restore the previous canonical unit exactly.
  let restored = false
  if (backupAbs && (await pathExists(backupAbs))) {
    if (await pathExists(targetAbs)) await removeDir(targetAbs)
    await fsp.rename(backupAbs, targetAbs)
    restored = true
  } else if (!journal.hadTarget && (await pathExists(targetAbs))) {
    await removeDir(targetAbs)
  }
  if (await pathExists(stagingAbs)) await removeDir(stagingAbs)
  await fsp.rm(journalFile, { force: true })
  await cleanupTempDirs(rootAbs)
  return { recovered: true, action: 'rolled-back', rootSessionId: journal.target, restored }
}

/**
 * Recover unfinished archive transactions under `archiveRoot`.
 * - prepared / backed-up journals are rolled back to the previous canonical
 * - installed journals are finalized (cleanup only, new canonical stays)
 * - orphan tmp-* directories without a journal are removed
 *
 * @returns {Promise<{recovered: boolean, action: string|null, rootSessionId: string|null}>}
 */
export async function recoverArchive(archiveRoot) {
  const rootAbs = path.resolve(archiveRoot)
  return withArchiveLock(rootAbs, async () => {
    if (!(await pathExists(rootAbs))) return { recovered: false, action: null, rootSessionId: null }
    return recoverArchiveUnlocked(rootAbs)
  })
}

/**
 * Stage `build(stagingAbs)` into tmp-<txId> and atomically replace
 * <archiveRoot>/<targetRootId> through the journal. Throws without leaving a
 * changed canonical unit when any step before commit fails.
 */
async function commitUnit({ rootAbs, targetRootId, now, build }) {
  const txId = `${Date.now().toString(36)}-${randomId(5)}`
  const stagingName = `tmp-${txId}`
  const stagingAbs = path.join(rootAbs, stagingName)
  const targetAbs = path.join(rootAbs, targetRootId)
  const hadTarget = await pathExists(targetAbs)
  const backupName = hadTarget ? `backup-${targetRootId}-${txId}` : null
  const journalFile = path.join(rootAbs, 'journal.json')
  const journal = {
    version: 1,
    txId,
    target: targetRootId,
    staging: stagingName,
    backup: backupName,
    hadTarget,
    phase: 'prepared',
    createdAt: now,
  }
  await fsp.mkdir(stagingAbs, { recursive: true })
  try {
    await build(stagingAbs)
  } catch (error) {
    await removeDir(stagingAbs).catch(() => {})
    throw error
  }
  try {
    await writeJsonAtomic(journalFile, journal)
  } catch (error) {
    await removeDir(stagingAbs).catch(() => {})
    throw error
  }
  try {
    if (hadTarget) {
      await fsp.rename(targetAbs, path.join(rootAbs, backupName))
      journal.phase = 'backed-up'
      await writeJsonAtomic(journalFile, journal)
    }
    await fsp.rename(stagingAbs, targetAbs)
    journal.phase = 'installed'
    await writeJsonAtomic(journalFile, journal)
  } catch (error) {
    // Roll back using the journal so a partial swap never stays canonical.
    try {
      await recoverArchiveUnlocked(rootAbs)
    } catch {
      // Keep the original failure; the journal remains for startup recovery.
    }
    throw error
  }
  await fsp.rm(journalFile, { force: true })
  await pruneBackups(rootAbs, targetRootId)
  return { txId, backup: backupName }
}

function buildOrigin(manifest, { deviceId = null, now, previous = null }) {
  return {
    sourceDeviceId: manifest.sourceDeviceId ?? previous?.sourceDeviceId ?? deviceId ?? null,
    importedAt: previous?.importedAt ?? now,
    revision: manifest.revision ?? previous?.revision ?? null,
    readOnly: true,
    importedBy: deviceId ?? previous?.importedBy ?? null,
    updatedAt: now,
  }
}

function branchAtSeq(branches) {
  let atSeq = null
  for (const branch of branches) {
    if (Number.isInteger(branch.atSeq) && (atSeq === null || branch.atSeq < atSeq)) atSeq = branch.atSeq
  }
  return atSeq
}

function buildFastForwardBundle(localBundle, remoteBundle) {
  const localEvents = new Map(localBundle.sessions.map((session) => [session.sessionId, session.events]))
  const localEntries = new Map(localBundle.manifest.sessions.map((entry) => [entry.sessionId, entry]))
  const remoteEvents = new Map(remoteBundle.sessions.map((session) => [session.sessionId, session.events]))
  const localDeclared = new Map((localBundle.manifest.attachments ?? []).map((entry) => [entry.attachmentId, entry]))
  const remoteDeclared = new Map((remoteBundle.manifest.attachments ?? []).map((entry) => [entry.attachmentId, entry]))

  const entries = []
  const sessions = []
  const attachments = []
  const attachmentsData = new Map()
  const seenAttachments = new Set()

  for (const remoteEntry of remoteBundle.manifest.sessions) {
    const sessionId = remoteEntry.sessionId
    const remoteSessionEvents = remoteEvents.get(sessionId)
    let useLocal = false
    if (localEntries.has(sessionId) && localEvents.has(sessionId)) {
      const comparison = compareEvents(localEvents.get(sessionId), remoteSessionEvents)
      // A remote that is behind on one session must never regress the archive.
      if (comparison.kind === 'localAhead') useLocal = true
    }
    const entry = useLocal ? localEntries.get(sessionId) : remoteEntry
    const events = useLocal ? localEvents.get(sessionId) : remoteSessionEvents
    const declared = useLocal ? localDeclared : remoteDeclared
    const primaryData = useLocal ? localBundle.attachmentsData : remoteBundle.attachmentsData
    const secondaryData = useLocal ? remoteBundle.attachmentsData : localBundle.attachmentsData
    entries.push(entry)
    sessions.push({ sessionId, events })
    for (const ref of collectAttachmentRefs(events)) {
      if (seenAttachments.has(ref.attachmentId)) continue
      const meta = declared.get(ref.attachmentId)
      if (!meta) continue
      const source = primaryData?.get(ref.attachmentId) ?? secondaryData?.get(ref.attachmentId) ?? null
      if (!source) continue
      seenAttachments.add(ref.attachmentId)
      attachments.push(meta)
      attachmentsData.set(ref.attachmentId, source)
    }
  }

  return {
    manifest: { ...remoteBundle.manifest, sessions: entries, attachments },
    sessions,
    attachmentsData,
  }
}

async function storeBranchUnlocked(rootId, unitDir, unitState, remoteBundle, plan, { deviceId, now }) {
  const branchId = branchIdFor(remoteBundle)
  if (unitState.branches.some((branch) => branch.id === branchId)) {
    return { branchId, existing: true }
  }
  const branchesDir = path.join(unitDir, 'branches')
  await fsp.mkdir(branchesDir, { recursive: true })
  for (const entry of await fsp.readdir(branchesDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith('.tmp-bundle-')) {
      await removeDir(path.join(branchesDir, entry.name)).catch(() => {})
    }
  }
  const branchDir = path.join(branchesDir, branchId)
  if (await pathExists(branchDir)) {
    // Leftover from a crash between storing the branch and updating state.
    const existing = await readBundle(branchDir)
    if (branchIdFor(existing) !== branchId) throw syncError('BRANCH_CORRUPT', `stored branch ${branchId} does not match its content digest`)
  } else {
    await writeBundle(branchDir, remoteBundle)
    const stored = await readBundle(branchDir)
    if (branchIdFor(stored) !== branchId) {
      await removeDir(branchDir).catch(() => {})
      throw syncError('BRANCH_CORRUPT', `stored branch ${branchId} does not match its content digest`)
    }
  }
  const branch = {
    id: branchId,
    fromDevice: remoteBundle.manifest.sourceDeviceId ?? deviceId ?? null,
    atSeq: branchAtSeq(plan.branches),
    createdAt: now,
  }
  const branches = [...unitState.branches, branch]
  await writeJsonAtomic(path.join(unitDir, 'state.json'), {
    ...unitState,
    rootSessionId: rootId,
    branches,
    updatedAt: now,
  })
  return { branchId, existing: false, branch }
}

/**
 * Import a bundle into the archive for its rootSessionId.
 *
 * - nothing archived yet        -> {result:'imported', rootSessionId, localRevision}
 * - identical (or stale remote) -> {result:'noop', rootSessionId, stale?}
 * - fast-forward                -> {result:'fast-forward', rootSessionId, localRevision, appended}
 * - diverged                    -> {result:'diverged', rootSessionId, branchId, existing, branches}
 *
 * @param {string} archiveRoot
 * @param {object} remoteBundle decoded bundle (events + attachmentsData or {path}/{buffer} map)
 * @param {{deviceId?: string, now?: string|number|Date}} [options]
 */
export async function importBundle(archiveRoot, remoteBundle, options = {}) {
  const rootAbs = path.resolve(archiveRoot)
  const now = isoNow(options.now)
  const deviceId = options.deviceId ?? null
  const normalized = normalizeBundle(remoteBundle, { strict: true })
  const remote = {
    manifest: normalized.manifest,
    sessions: normalized.sessions,
    attachmentsData: remoteBundle.attachmentsData,
  }
  const rootId = assertRootId(remote.manifest.rootSessionId)

  return withArchiveLock(rootAbs, async () => {
    await fsp.mkdir(rootAbs, { recursive: true })
    await recoverArchiveUnlocked(rootAbs)
    const unitDir = path.join(rootAbs, rootId)
    if (!(await pathExists(unitDir))) {
      const state = {
        rootSessionId: rootId,
        canonical: 'main',
        branches: [],
        localRevision: 1,
        updatedAt: now,
      }
      const origin = buildOrigin(remote.manifest, { deviceId, now })
      await commitUnit({
        rootAbs,
        targetRootId: rootId,
        now,
        build: async (stagingAbs) => {
          await writeBundle(stagingAbs, remote, { allowExisting: true })
          await writeJsonAtomic(path.join(stagingAbs, 'origin.json'), origin)
          await writeJsonAtomic(path.join(stagingAbs, 'state.json'), state)
          await readBundle(stagingAbs)
        },
      })
      return { result: 'imported', rootSessionId: rootId, localRevision: state.localRevision }
    }

    const unitState = await readState(unitDir)
    const unitOrigin = await readOrigin(unitDir)
    const localBundle = await readBundle(unitDir)
    const plan = planBundleSync(localBundle, remote)

    if (plan.action === 'import') {
      // State exists but canonical bundle is unusable; never guess.
      throw syncError('ARCHIVE_STATE_INVALID', `archive unit ${rootId} has state but no readable canonical bundle`)
    }
    if (plan.action === 'noop') {
      return { result: 'noop', rootSessionId: rootId, ...(plan.stale ? { stale: true } : {}) }
    }
    if (plan.action === 'diverged') {
      const stored = await storeBranchUnlocked(rootId, unitDir, unitState, remote, plan, { deviceId, now })
      return { result: 'diverged', rootSessionId: rootId, branchId: stored.branchId, existing: stored.existing, branches: plan.branches }
    }

    // fast-forward: replace the whole unit atomically, preserving branches and takenOver.
    const merged = buildFastForwardBundle(localBundle, remote)
    const newState = {
      ...unitState,
      rootSessionId: rootId,
      canonical: 'main',
      localRevision: unitState.localRevision + 1,
      updatedAt: now,
    }
    const newOrigin = buildOrigin(merged.manifest, { deviceId, now, previous: unitOrigin })
    await commitUnit({
      rootAbs,
      targetRootId: rootId,
      now,
      build: async (stagingAbs) => {
        const oldBranches = path.join(unitDir, 'branches')
        if (await pathExists(oldBranches)) {
          await fsp.cp(oldBranches, path.join(stagingAbs, 'branches'), { recursive: true })
        }
        await writeBundle(stagingAbs, merged, { allowExisting: true })
        await writeJsonAtomic(path.join(stagingAbs, 'origin.json'), newOrigin)
        await writeJsonAtomic(path.join(stagingAbs, 'state.json'), newState)
        await readBundle(stagingAbs)
      },
    })
    return {
      result: 'fast-forward',
      rootSessionId: rootId,
      localRevision: newState.localRevision,
      appended: plan.sessions.map((session) => ({
        sessionId: session.sessionId,
        action: session.action,
        count: session.appendEvents.length,
      })),
    }
  })
}

/**
 * Summaries of archived root units (canonical units only; backups, temp dirs
 * and branches are not listed directly).
 */
export async function listArchived(archiveRoot) {
  const rootAbs = path.resolve(archiveRoot)
  let entries
  try {
    entries = await fsp.readdir(rootAbs, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const summaries = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const rootId = entry.name
    if (!isValidSessionId(rootId) || rootId.startsWith('tmp-') || rootId.startsWith('backup-') || rootId === 'branches') continue
    const unitDir = path.join(rootAbs, rootId)
    if (!(await pathExists(path.join(unitDir, 'state.json'))) || !(await pathExists(path.join(unitDir, 'manifest.json')))) continue
    const state = await readState(unitDir)
    const manifest = await readJsonFile(path.join(unitDir, 'manifest.json'), 'ARCHIVE_MANIFEST_INVALID', 'manifest.json')
    const origin = await readOrigin(unitDir)
    summaries.push({
      rootSessionId: state.rootSessionId ?? rootId,
      canonical: state.canonical ?? 'main',
      branches: state.branches,
      localRevision: state.localRevision,
      updatedAt: state.updatedAt ?? null,
      takenOver: state.takenOver ?? null,
      forkedFrom: state.forkedFrom ?? null,
      origin,
      sessionCount: Array.isArray(manifest.sessions) ? manifest.sessions.length : 0,
      createdAt: manifest.createdAt ?? null,
      revision: manifest.revision ?? null,
      sourceDeviceId: manifest.sourceDeviceId ?? null,
      appVersion: manifest.appVersion ?? null,
      sessionIds: Array.isArray(manifest.sessions) ? manifest.sessions.map((item) => item.sessionId) : [],
    })
  }
  summaries.sort((a, b) => {
    const left = a.updatedAt ?? ''
    const right = b.updatedAt ?? ''
    if (left > right) return -1
    if (left < right) return 1
    return a.rootSessionId < b.rootSessionId ? -1 : a.rootSessionId > b.rootSessionId ? 1 : 0
  })
  return summaries
}

/** Read a verified archived bundle: canonical by default, or a stored branch with `branchId`. */
export async function readArchived(archiveRoot, rootId, branchId) {
  const rootAbs = path.resolve(archiveRoot)
  assertRootId(rootId)
  const unitDir = path.join(rootAbs, rootId)
  if (!(await pathExists(unitDir))) {
    throw syncError('ARCHIVE_NOT_FOUND', `no archived unit for ${rootId}`, { rootId })
  }
  if (branchId === undefined || branchId === null) {
    return readBundle(unitDir)
  }
  const state = await readState(unitDir)
  const branch = state.branches.find((item) => item.id === branchId)
  if (!branch) throw syncError('BRANCH_NOT_FOUND', `no branch ${branchId} in archive unit ${rootId}`, { rootId, branchId })
  const branchAbs = resolveInside(unitDir, 'branches', branch.id)
  if (!(await pathExists(branchAbs))) throw syncError('BRANCH_NOT_FOUND', `branch directory missing for ${branchId}`, { rootId, branchId })
  return readBundle(branchAbs)
}

/**
 * Resolve one stored divergence branch.
 *
 * - 'keep-local': discard the branch, canonical untouched
 * - 'use-remote': promote the branch to canonical (previous canonical kept as backup)
 * - 'fork': create a NEW root unit under a fresh rootSessionId with fresh
 *   session ids (session-<uuid> or bare uuid following the original style),
 *   rewrite manifest parentSessionId links and record manifest.forkedFrom;
 *   event payloads are copied verbatim (no event-level reference rewrite).
 *   The branch is removed from the original unit after the fork commits.
 *
 * @param {string} archiveRoot
 * @param {string} rootId
 * @param {{branchId: string, action: 'use-remote'|'keep-local'|'fork', now?: string|number|Date}} options
 */
export async function resolveDivergence(archiveRoot, rootId, options = {}) {
  const rootAbs = path.resolve(archiveRoot)
  const { branchId, action } = options
  const now = isoNow(options.now)
  if (action !== 'use-remote' && action !== 'keep-local' && action !== 'fork') {
    throw syncError('INVALID_ACTION', `unknown divergence action: ${String(action)}`)
  }
  assertRootId(rootId)

  return withArchiveLock(rootAbs, async () => {
    await fsp.mkdir(rootAbs, { recursive: true })
    await recoverArchiveUnlocked(rootAbs)
    const unitDir = path.join(rootAbs, rootId)
    if (!(await pathExists(unitDir))) {
      throw syncError('ARCHIVE_NOT_FOUND', `no archived unit for ${rootId}`, { rootId })
    }
    const state = await readState(unitDir)
    const branch = state.branches.find((item) => item.id === branchId)
    if (!branch) throw syncError('BRANCH_NOT_FOUND', `no branch ${String(branchId)} in archive unit ${rootId}`, { rootId, branchId })
    const branchAbs = resolveInside(unitDir, 'branches', branch.id)
    if (!(await pathExists(branchAbs))) throw syncError('BRANCH_NOT_FOUND', `branch directory missing for ${branch.id}`, { rootId, branchId })
    const branchBundle = await readBundle(branchAbs)
    if (branchIdFor(branchBundle) !== branch.id) {
      throw syncError('BRANCH_CORRUPT', `stored branch ${branch.id} does not match its content digest`, { rootId, branchId })
    }
    const unitOrigin = await readOrigin(unitDir)
    const remainingBranches = state.branches.filter((item) => item.id !== branch.id)

    if (action === 'keep-local') {
      const nextState = { ...state, branches: remainingBranches, updatedAt: now }
      await writeJsonAtomic(path.join(unitDir, 'state.json'), nextState)
      await removeDir(branchAbs)
      return { result: 'keep-local', rootSessionId: rootId, branchId: branch.id }
    }

    if (action === 'use-remote') {
      const nextState = {
        ...state,
        rootSessionId: rootId,
        canonical: 'main',
        branches: remainingBranches,
        localRevision: state.localRevision + 1,
        updatedAt: now,
      }
      delete nextState.takenOver
      const nextOrigin = {
        ...(buildOrigin(branchBundle.manifest, { now, previous: unitOrigin })),
        promotedFrom: branch.id,
      }
      await commitUnit({
        rootAbs,
        targetRootId: rootId,
        now,
        build: async (stagingAbs) => {
          const oldBranches = path.join(unitDir, 'branches')
          if (await pathExists(oldBranches)) {
            await fsp.cp(oldBranches, path.join(stagingAbs, 'branches'), { recursive: true })
            await removeDir(path.join(stagingAbs, 'branches', branch.id))
          }
          await writeBundle(stagingAbs, branchBundle, { allowExisting: true })
          await writeJsonAtomic(path.join(stagingAbs, 'origin.json'), nextOrigin)
          await writeJsonAtomic(path.join(stagingAbs, 'state.json'), nextState)
          await readBundle(stagingAbs)
        },
      })
      return {
        result: 'use-remote',
        rootSessionId: rootId,
        branchId: branch.id,
        canonical: 'main',
        localRevision: nextState.localRevision,
      }
    }

    // fork
    const idMap = {}
    for (const entry of branchBundle.manifest.sessions) {
      idMap[entry.sessionId] = entry.sessionId.startsWith('session-') ? `session-${newUuid()}` : newUuid()
    }
    const oldRootId = branchBundle.manifest.rootSessionId
    const newRootId = idMap[oldRootId]
    if (newRootId === oldRootId || !isValidSessionId(newRootId)) {
      throw syncError('FORK_FAILED', 'could not allocate a fresh root session id')
    }
    if (await pathExists(path.join(rootAbs, newRootId))) {
      throw syncError('ROOT_EXISTS', `fork target already exists: ${newRootId}`, { rootSessionId: newRootId })
    }
    const newEntries = branchBundle.manifest.sessions.map((entry) => {
      const newSessionId = idMap[entry.sessionId]
      let parentSessionId = null
      if (entry.sessionId !== oldRootId) {
        parentSessionId = entry.parentSessionId ? (idMap[entry.parentSessionId] ?? null) : null
      }
      return { ...entry, sessionId: newSessionId, parentSessionId }
    })
    const forkManifest = {
      ...branchBundle.manifest,
      bundleId: newUuid(),
      rootSessionId: newRootId,
      sessions: newEntries,
      createdAt: now,
      forkedFrom: rootId,
      forkedFromBranchId: branch.id,
      forkedAt: now,
    }
    const forkSessions = branchBundle.sessions.map((session) => ({ sessionId: idMap[session.sessionId], events: session.events }))
    const forkBundle = { manifest: forkManifest, sessions: forkSessions, attachmentsData: branchBundle.attachmentsData }
    const forkState = {
      rootSessionId: newRootId,
      canonical: 'main',
      branches: [],
      localRevision: 1,
      updatedAt: now,
      forkedFrom: rootId,
      forkedFromBranchId: branch.id,
    }
    const forkOrigin = {
      sourceDeviceId: branchBundle.manifest.sourceDeviceId ?? null,
      importedAt: now,
      revision: forkManifest.revision ?? null,
      readOnly: true,
      forkedFrom: rootId,
    }
    await commitUnit({
      rootAbs,
      targetRootId: newRootId,
      now,
      build: async (stagingAbs) => {
        await writeBundle(stagingAbs, forkBundle, { allowExisting: true })
        await writeJsonAtomic(path.join(stagingAbs, 'origin.json'), forkOrigin)
        await writeJsonAtomic(path.join(stagingAbs, 'state.json'), forkState)
        await readBundle(stagingAbs)
      },
    })
    // Fork is committed; retire the branch on the original unit.
    const nextState = { ...state, branches: remainingBranches, updatedAt: now }
    await writeJsonAtomic(path.join(unitDir, 'state.json'), nextState)
    await removeDir(branchAbs)
    return {
      result: 'fork',
      rootSessionId: newRootId,
      forkedFrom: rootId,
      branchId: branch.id,
      localRevision: forkState.localRevision,
    }
  })
}

/**
 * Take over the canonical root session of an archived unit into the local DSH
 * through sessionData.create. Creates a fresh `session-<uuid>` at `targetCwd`
 * with the archived events as seed; the imported session id is never resumed.
 * Refuses with `{ok:false, error:'already taken over'}` when state.takenOver is set.
 *
 * @param {string} archiveRoot
 * @param {string} rootId
 * @param {{targetCwd: string, sessionData: object, now?: string|number|Date}} options
 * @returns {Promise<{ok: true, forkSessionId: string} | {ok: false, error: string, forkSessionId?: string}>}
 */
export async function takeoverArchived(archiveRoot, rootId, options = {}) {
  const rootAbs = path.resolve(archiveRoot)
  const { targetCwd, sessionData } = options
  const now = isoNow(options.now)
  assertRootId(rootId)
  if (!sessionData || typeof sessionData.create !== 'function') {
    throw syncError('SESSION_DATA_UNAVAILABLE', 'sessionData service with create() is required')
  }
  if (typeof targetCwd !== 'string' || targetCwd.length === 0) {
    throw syncError('INVALID_CWD', 'targetCwd must be a non-empty string')
  }
  return withArchiveLock(rootAbs, async () => {
    await recoverArchiveUnlocked(rootAbs)
    const unitDir = path.join(rootAbs, rootId)
    if (!(await pathExists(path.join(unitDir, 'state.json')))) {
      throw syncError('ARCHIVE_NOT_FOUND', `no archived unit for ${rootId}`, { rootId })
    }
    const state = await readState(unitDir)
    if (state.takenOver) {
      return { ok: false, error: 'already taken over', forkSessionId: state.takenOver.forkSessionId }
    }
    const bundle = await readBundle(unitDir)
    const rootEntry = bundle.manifest.sessions.find((entry) => entry.sessionId === bundle.manifest.rootSessionId)
    const rootSession = bundle.sessions.find((session) => session.sessionId === bundle.manifest.rootSessionId)
    if (!rootEntry || !rootSession) {
      throw syncError('ARCHIVE_STATE_INVALID', `archive unit ${rootId} has no root session`)
    }
    let newSessionId = `session-${newUuid()}`
    while (newSessionId === rootEntry.sessionId) newSessionId = `session-${newUuid()}`
    const { forkSessionId } = await createSeededDshSession({
      sessionData,
      sessionId: newSessionId,
      events: rootSession.events,
      targetCwd,
      agentPreset: rootEntry.agentPreset ?? null,
      createdAt: now,
    })
    const nextState = {
      ...state,
      takenOver: { forkSessionId, at: now },
      updatedAt: now,
    }
    await writeJsonAtomic(path.join(unitDir, 'state.json'), nextState)
    return { ok: true, forkSessionId }
  })
}
