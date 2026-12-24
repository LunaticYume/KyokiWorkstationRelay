import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createSeededDshSession, exportRootToBundle, importBundle, readArchived, readBundle } from './index.js'

/**
 * Background workspace-session sync for LAN peers.
 *
 * Scope is deliberately conservative: exporting a local root refreshes a
 * Relay archive unit which is pushed to the paired device. Incoming bundles
 * first enter the local archive; a first arrival is seeded into a brand-new
 * DSH session only when the workspace mapping is confirmed. Existing DSH
 * sessions and archive branches are never rewritten here.
 */

export const SYNC_PROTOCOL = 'kyoki-session-sync/v1'
const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024
const MAX_ROOTS_PER_RUN = 2
const MAX_BACKOFF_MS = 5 * 60 * 1000

function safeSegment(value) {
  return typeof value === 'string' && value !== '' && !/[\\/\0]/.test(value) && value !== '.' && value !== '..'
}

export function normalizeRelativeDir(value) {
  if (value === '' || value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > 500) return null
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (normalized === '') return ''
  if (/^[A-Za-z]:/.test(normalized) || normalized.startsWith('/') || normalized.includes('\0')) return null
  const parts = normalized.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
  return parts.join('/')
}

export function createSessionSync({
  store, root, archiveRoot, deviceId, logger = console,
  getPersistence, getAttachments, getWorkspaceIds, getLiveIds, getPeerToken, getWorkspaceDescriptor, appVersion = null,
}) {
  const stateFile = path.join(root, 'session-sync-state.json')
  const staging = path.join(root, 'session-staging')
  let state = loadState()
  let running = false

  function loadState() {
    try {
      const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      return {
        version: 1,
        keys: data?.keys && typeof data.keys === 'object' ? data.keys : {},
        links: data?.links && typeof data.links === 'object' ? data.links : {},
        materializing: data?.materializing && typeof data.materializing === 'object' ? data.materializing : {},
      }
    } catch {
      return { version: 1, keys: {}, links: {}, materializing: {} }
    }
  }

  function saveState() {
    try {
      fs.mkdirSync(root, { recursive: true })
      const tmp = `${stateFile}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
      fs.renameSync(tmp, stateFile)
    } catch (error) {
      logger.warn?.(`session sync state write failed: ${error?.message ?? error}`)
    }
  }

  const outboundKey = (shareId, peerId, rootSessionId) => `${shareId}|${peerId}|${rootSessionId}`
  const inboundKey = (shareId, peerId, rootSessionId) => `in:${shareId}|${peerId}|${rootSessionId}`

  function excludedLocalSessionIds() {
    return new Set(Object.values(state.links).filter((link) => link && link.origin === 'relay-sync').map((link) => link.localSessionId))
  }

  function selectRoots({ allIds, mode, selectedIds, excluded, snapshots }) {
    const available = new Set(Array.isArray(allIds) ? allIds : [])
    const excludedSet = excluded instanceof Set ? excluded : new Set(excluded || [])
    let candidates
    if (mode === 'all') candidates = [...available]
    else if (mode === 'selected') candidates = [...new Set(selectedIds || [])].filter((id) => available.has(id))
    else candidates = []
    candidates = candidates.filter((id) => !excludedSet.has(id))
    const parent = new Map()
    for (const snapshot of snapshots || []) {
      const id = snapshot?.header?.id
      if (id) parent.set(id, snapshot.header.parentSession ?? null)
    }
    const roots = candidates.filter((id) => {
      let cursor = parent.get(id) ?? null
      const seen = new Set([id])
      while (cursor && !seen.has(cursor)) {
        if (excludedSet.has(cursor)) return false
        if (available.has(cursor) && candidates.includes(cursor)) return false
        seen.add(cursor)
        cursor = parent.get(cursor) ?? null
      }
      return true
    })
    return roots.sort()
  }

  async function runOutbound({ share, peer, direction }) {
    if (!share || !peer || peer.kind !== 'lan' || !share.workspaceId) return
    if (share.syncEnabled === false || share.sessionSyncMode === 'files' || !share.sessionSyncMode) return
    if (!['send', 'both'].includes(direction)) return
    const persistence = getPersistence?.()
    const token = getPeerToken?.(peer.peerId)
    if (!persistence || !token || !peer.url) return
    const snapshots = await persistence.list()
    const live = new Set(getLiveIds?.() || [])
    const workspaceIds = await getWorkspaceIds?.(share.workspaceId)
    const roots = selectRoots({
      allIds: workspaceIds || [], mode: share.sessionSyncMode, selectedIds: share.sessionSyncIds,
      excluded: excludedLocalSessionIds(), snapshots,
    })
    const byId = new Map(snapshots.map((snapshot) => [snapshot.header?.id, snapshot]))
    const descriptor = getWorkspaceDescriptor?.(share.workspaceId) ?? null
    if (!descriptor || typeof descriptor.path !== 'string' || descriptor.path === '') return
    const relativeToShare = share.rootPath ? path.relative(path.resolve(share.rootPath), path.resolve(descriptor.path)).replace(/\\/g, '/') : ''
    const safeRelative = relativeToShare === '' || (!relativeToShare.startsWith('..') && !path.isAbsolute(relativeToShare)) ? relativeToShare : ''
    const workspaceLeaf = path.basename(descriptor.path)
    fs.mkdirSync(staging, { recursive: true })
    let budget = MAX_ROOTS_PER_RUN
    for (const rootId of roots) {
      if (budget <= 0) break
      const key = outboundKey(share.shareId, peer.peerId, rootId)
      const record = state.keys[key] ?? { attempts: 0 }
      const now = Date.now()
      if (record.retryAt && record.retryAt > now) continue
      if (live.has(rootId)) {
        state.keys[key] = { ...record, status: 'pending-live', lastAt: now }
        continue
      }
      const snapshot = byId.get(rootId)
      if (!snapshot) { state.keys[key] = { ...record, status: 'stale', lastAt: now }; continue }
      const fingerprint = `${snapshot.revision ?? snapshot.lastSeq ?? snapshot.eventCount ?? 'unknown'}|${snapshot.header?.updatedAt ?? snapshot.updatedAt ?? ''}`
      if (record.status === 'synced' && record.sentFingerprint === fingerprint) continue
      budget -= 1
      const destDir = path.join(staging, `bg-${crypto.randomUUID()}`)
      try {
        await exportRootToBundle({
          persistence, attachments: getAttachments?.() ?? null, rootId, destDir,
          sourceDeviceId: deviceId, appVersion, includeAttachments: true, liveIds: live,
        })
        const bundle = await readBundle(destDir)
        const archived = await importBundle(archiveRoot, bundle, { deviceId })
        const sent = archived.result === 'diverged' ? await readArchived(archiveRoot, rootId, archived.branchId) : await readArchived(archiveRoot, rootId)
        const attachments = []
        let total = 0
        for (const [attachmentId, entry] of sent.attachmentsData ?? []) {
          const buffer = entry.buffer ?? await fsp.readFile(entry.path)
          total += buffer.length
          if (total > MAX_ATTACHMENT_BYTES) throw new Error('session bundle attachments exceed the 32 MiB transfer cap')
          attachments.push({ attachmentId, data: buffer.toString('base64') })
        }
        const payload = {
          syncProtocol: SYNC_PROTOCOL,
          origin: {
            shareId: share.shareId,
            workspace: {
              relativeDir: safeRelative,
              leafName: workspaceLeaf,
              displayTitle: descriptor.title || workspaceLeaf,
            },
            rootSessionId: rootId,
          },
          manifest: sent.manifest,
          sessions: sent.sessions.map((session) => ({ sessionId: session.sessionId, events: session.events })),
          attachments,
        }
        const response = await fetch(`${String(peer.url).replace(/\/+$/, '')}/relay/peer/session/import`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(120_000),
        })
        if (!response.ok) throw new Error(`peer refused background session import (HTTP ${response.status})`)
        const answer = await response.json().catch(() => ({}))
        if (answer.autoError) throw new Error(`peer could not apply background session: ${answer.autoError}`)
        if (answer.pendingMapping || answer.reason === 'unmapped' || answer.reason === 'workspace mapping pending') throw new Error('peer has not confirmed this workspace mapping yet')
        state.keys[key] = {
          ...record, status: 'synced', sentFingerprint: fingerprint, sentAt: Date.now(), lastAt: Date.now(),
          attempts: 0, retryAt: 0, lastError: null, remoteResult: answer?.result ?? answer?.error ?? null,
          pendingApply: Boolean(answer?.pendingApply),
        }
        saveState()
      } catch (error) {
        const attempts = (record.attempts ?? 0) + 1
        state.keys[key] = {
          ...record, status: 'error', attempts, lastAt: now, lastError: String(error?.message ?? error),
          retryAt: now + Math.min(MAX_BACKOFF_MS, 30_000 * 2 ** Math.min(attempts, 5)),
        }
        saveState()
      } finally {
        try { fs.rmSync(destDir, { recursive: true, force: true }) } catch { /* staging cleanup */ }
      }
    }
    saveState()
  }

  async function run(runContext) {
    if (running) return
    running = true
    try { await runOutbound(runContext) }
    finally { running = false }
  }

  async function materialize({ localShare, workspace, rootId, peerId, archiveRoot: archive, sessionData }) {
    const key = inboundKey(localShare.shareId, peerId, rootId)
    if (state.links[key]) return { autoMaterialized: false, alreadyMaterialized: true, localSessionId: state.links[key].localSessionId, result: 'noop' }
    if (!sessionData || typeof sessionData.create !== 'function') {
      state.keys[key] = { ...(state.keys[key] || {}), status: 'pending-apply', reason: 'sessionData unavailable' }
      saveState()
      return { autoMaterialized: false, reason: 'sessionData unavailable', pendingApply: true }
    }
    const bundle = await readArchived(archive, rootId)
    const rootSession = bundle.sessions.find((session) => session.sessionId === rootId)
    if (!rootSession) throw new Error('root session is missing from the archive bundle')
    const rootMeta = bundle.manifest.sessions.find((entry) => entry.sessionId === rootId)
    const operationId = crypto.randomUUID()
    state.materializing[key] = { operationId, at: Date.now(), workspaceId: workspace.workspaceId, cwd: workspace.path }
    saveState()
    const created = await createSeededDshSession({
      sessionData, events: rootSession.events, targetCwd: workspace.path,
      agentPreset: rootMeta?.agentPreset ?? null, createdAt: rootMeta?.createdAt ?? undefined,
    })
    delete state.materializing[key]
    state.links[key] = {
      localSessionId: created.forkSessionId, rootSessionId: rootId, workspaceId: workspace.workspaceId,
      shareId: localShare.shareId, peerId, origin: 'relay-sync', at: Date.now(),
    }
    state.keys[key] = { ...(state.keys[key] || {}), status: 'materialized', lastAt: Date.now(), pendingApply: false }
    saveState()
    return { autoMaterialized: true, localSessionId: created.forkSessionId, result: 'imported' }
  }

  /** Hook called by the peer server after a background bundle was validated and archived. */
  async function handleInbound({ peer, payload, result, localShare, workspace, sessionData, archiveRoot: archiveRootOverride }) {
    if (!payload || payload.syncProtocol !== SYNC_PROTOCOL) return result
    const origin = payload.origin
    if (!origin || typeof origin.shareId !== 'string' || origin.shareId === '') throw new Error('background session import: origin.shareId is required')
    if (!origin.workspace || typeof origin.workspace.leafName !== 'string' || !safeSegment(origin.workspace.leafName)) throw new Error('background session import: invalid workspace leafName')
    const relativeDir = normalizeRelativeDir(origin.workspace.relativeDir)
    if (relativeDir === null) throw new Error('background session import: invalid workspace relativeDir')
    const rootId = payload.manifest?.rootSessionId
    if (typeof rootId !== 'string' || origin.rootSessionId !== rootId) throw new Error('background session import: origin root does not match manifest')
    if (!localShare || localShare.syncEnabled === false) return { ...result, autoMaterialized: false, reason: 'unmapped' }
    if (!['all', 'selected'].includes(localShare.sessionSyncMode)) return { ...result, autoMaterialized: false, reason: 'receiver-files-only' }
    const direction = storeDirection(localShare, peer.peerId)
    if (!['receive', 'both'].includes(direction)) throw new Error('background session import: this share direction does not accept sessions')
    const key = inboundKey(localShare.shareId, peer.peerId, rootId)
    const archive = archiveRootOverride || archiveRoot
    if (result?.result === 'diverged') {
      state.keys[key] = { ...(state.keys[key] || {}), status: 'diverged', branchId: result.branchId ?? null, lastAt: Date.now() }
      saveState()
      return { ...result, autoMaterialized: false, pendingDecision: true }
    }
    if (result?.result === 'noop') return { ...result, autoMaterialized: false }
    if (result?.result === 'fast-forward') {
      const link = state.links[key]
      if (link) {
        state.keys[key] = { ...(state.keys[key] || {}), status: 'pending-apply', pendingApply: true, lastAt: Date.now() }
        saveState()
        return { ...result, autoMaterialized: false, pendingApply: true }
      }
    }
    if (!workspace || typeof workspace.path !== 'string' || workspace.path === '') {
      state.keys[key] = { ...(state.keys[key] || {}), status: 'pending-mapping', lastAt: Date.now() }
      saveState()
      return { ...result, autoMaterialized: false, reason: 'workspace mapping pending', pendingMapping: true }
    }
    try {
      const materialized = await materialize({ localShare, workspace, rootId, peerId: peer.peerId, archive, sessionData })
      saveState()
      return { ...result, ...materialized }
    } catch (error) {
      state.keys[key] = { ...(state.keys[key] || {}), status: 'materialize-error', lastError: String(error?.message ?? error), retryAt: Date.now() + 60000 }
      delete state.materializing[key]
      saveState()
      return { ...result, autoMaterialized: false, autoError: String(error?.message ?? error) }
    }
  }

  function storeDirection(share, peerId) {
    const selection = Array.isArray(share.peers) ? share.peers.find((entry) => entry.peerId === peerId) : null
    const shareMode = share.mode === 'send-only' ? 'send' : share.mode === 'receive-only' ? 'receive' : 'both'
    const peerMode = selection?.direction ?? 'both'
    const rank = { off: 0, send: 1, receive: 2, both: 3 }
    if (shareMode === 'off' || peerMode === 'off') return 'off'
    if (shareMode === 'both') return peerMode
    if (peerMode === 'both') return shareMode
    return shareMode === peerMode ? shareMode : 'off'
  }

  function status() {
    return {
      keys: Object.entries(state.keys).map(([key, value]) => ({ key, ...value })),
      links: Object.values(state.links).map((link) => ({ ...link })),
      pendingApply: Object.values(state.keys).filter((entry) => entry?.pendingApply).length,
      diverged: Object.values(state.keys).filter((entry) => entry?.status === 'diverged').length,
      errors: Object.values(state.keys).filter((entry) => entry?.status === 'error' || entry?.status === 'materialize-error').length,
    }
  }

  return { run, handleInbound, status, selectRoots, normalizeRelativeDir }
}
