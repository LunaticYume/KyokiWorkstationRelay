import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getAccountInfo, clearAccountCache, accountFingerprint, judgeFingerprint } from './src/account.js'
import { createDiscovery } from './src/discovery.js'
import { createEngine, ensureDeviceId } from './src/engine.js'
import { TRANSPORT_FIELDS, TRANSPORTS } from './src/endpoints/index.js'
import { hashText } from './src/hash.js'
import { createMetastore, storageRoot } from './src/metastore.js'
import { isSafeId, safeChildPath } from './src/ids.js'
import { createExcluder } from './src/scan.js'
import { closePairingWindows, createPeerServer, isPairingCodeActive, openPairingWindow } from './src/server.js'
import { resolveInside } from './src/transfer.js'
import { RULE_MODES, normalizeRel, pruneRules, resolveWithSource, setRule } from './src/treerules.js'
import {
  exportRootToBundle, importBundle, listArchived, readArchived, readBundle, recoverArchive,
  resolveDivergence, takeoverArchived,
} from './src/session-sync/index.js'
import { createSessionSync } from './src/session-sync/background.js'
import { buildWorkspaceOffers, isSafeRelativeDir, normalizeMappingsDoc, setProfilePatch } from './src/peer-mappings.js'
import {
  addGroup, addParentGroup, applyLegacyPatch, assignShare, assignWorkspace, commonParentCandidate, deleteGroup,
  ensureWorkspaceGroupingOnShare, groupForShare, groupForWorkspace, importLegacyHomepageLayout, isV2, migrateDoc,
  moveGroup, organize, projectLegacy, publishDoc,
  updateGroup, validateShareRoot,
} from './src/groups.js'

export const name = '@local/kyoki-workstation-relay'
const NAMESPACE = 'relay'
const VERSION = '0.9.11'
const SHARE_MODES = ['send-receive', 'send-only', 'receive-only']
const PEER_DIRECTIONS = ['both', 'send', 'receive', 'off']
const DEFAULT_OVERFLOW_THRESHOLD = 5
const OVERFLOW_THRESHOLD_MIN = 3
const OVERFLOW_THRESHOLD_MAX = 50

const schema = await loadSchema()

async function loadSchema() {
  try {
    const loaded = await import('@deepseek-ai/schemastery')
    return loaded.default ?? loaded
  } catch {
    return null
  }
}

export const Config = schema === null ? undefined : schema.object({
  enabled: schema.boolean().default(true).description('启用同步引擎；关闭后不监听、不扫描、不同步。'),
  listenEnabled: schema.boolean().default(false).description('启用 LAN 监听；默认关闭。未配置 TLS 时为明文通信，无 TLS 仅限可信局域网，请勿暴露到公网。'),
  listen: schema.object({
    host: schema.string().default('127.0.0.1').description('LAN 监听地址；默认 127.0.0.1，仅本机可访问。0.0.0.0 监听全部网卡，无 TLS 仅限可信局域网。'),
    port: schema.number().min(1024).max(65535).default(34455).description('LAN 监听端口。'),
    certPath: schema.string().default('').description('TLS 证书路径；留空则以 HTTP 运行（仅限可信局域网）。'),
    keyPath: schema.string().default('').description('TLS 私钥路径。'),
  }).description('局域网对等服务。'),
  discovery: schema.boolean().default(true).description('发送局域网 UDP 发现信标。'),
  verifySameAccount: schema.boolean().default(false).description('要求对等端登录同一 DeepSeek 账号（指纹校验）。'),
  accountMismatch: schema.union([schema.const('warn'), schema.const('block')]).default('warn').description('账号指纹不一致或未登录时的处置。'),
  conflictPolicy: schema.union([schema.const('keep-both'), schema.const('latest-mtime'), schema.const('ask')]).default('keep-both').description('双向修改冲突的默认裁决策略。'),
  scanIntervalSeconds: schema.number().min(10).max(3600).default(30).description('共享目录周期扫描与同步间隔（秒）。'),
  maxFileSizeMiB: schema.number().min(1).default(512).description('参与同步的单文件上限（MiB）。'),
  exposeTool: schema.boolean().default(false).volatile().description('向 Agent 会话暴露 workstation_relay 工具（默认关闭）。'),
  toolLanguage: schema.union([schema.const('auto'), schema.const('en'), schema.const('zh')]).default('auto').volatile().description('工具输出语言；auto 跟随界面语言。'),
})

function serviceOf(ctx, serviceName) {
  try {
    const value = ctx.get(serviceName)
    return value === undefined || value === null ? null : value
  } catch {
    return null
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeOverflowThreshold(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_OVERFLOW_THRESHOLD
  return Math.min(OVERFLOW_THRESHOLD_MAX, Math.max(OVERFLOW_THRESHOLD_MIN, Math.round(value)))
}

function workspaceDirectory(registry, workspace) {
  try {
    const environmentId = workspace && workspace.defaultEnvironmentId
    if (typeof environmentId !== 'string' || environmentId === '') return ''
    const directory = registry && registry.environments && typeof registry.environments.mainDirectory === 'function'
      ? registry.environments.mainDirectory(environmentId)
      : ''
    return typeof directory === 'string' ? directory : ''
  } catch {
    return ''
  }
}

function workspaceStatus(directory) {
  if (typeof directory !== 'string' || directory === '') return 'unknown'
  try {
    if (!fs.statSync(directory).isDirectory()) return 'unknown'
    fs.accessSync(directory, fs.constants.R_OK)
    return 'ok'
  } catch {
    return 'unknown'
  }
}

function serializeWorkspace(workspace, registry) {
  if (!workspace || typeof workspace !== 'object') return null
  const directory = workspaceDirectory(registry, workspace)
  return {
    id: String(workspace.id ?? ''),
    path: directory,
    title: String(workspace.title ?? ''),
    updatedAt: workspace.updatedAt ?? null,
    sessions: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.length : 0,
    status: workspaceStatus(directory),
  }
}

export function apply(ctx, config) {
  const logger = ctx.logger ?? console
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh')
  const root = storageRoot({ DSH_HOME: home }, () => home)
  const store = createMetastore(root)
  const device = ensureDeviceId(store)
  const secretsFile = path.join(root, 'secrets.json')
  const settingsFile = path.join(root, 'settings.json')

  function readSettings() {
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
      return isPlainObject(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }

  function writeSettings(next) {
    fs.mkdirSync(root, { recursive: true })
    const tmp = settingsFile + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2))
    fs.renameSync(tmp, settingsFile)
  }

  const readConfig = () => {
    const settings = readSettings()
    return {
      enabled: typeof settings.enabled === 'boolean' ? settings.enabled : config?.enabled !== false,
      conflictPolicy: typeof config?.conflictPolicy === 'string' ? config.conflictPolicy : 'keep-both',
      scanIntervalSeconds: Number.isFinite(config?.scanIntervalSeconds) ? config.scanIntervalSeconds : 30,
      maxFileSizeMiB: Number.isFinite(config?.maxFileSizeMiB) ? config.maxFileSizeMiB : 512,
      verifySameAccount: typeof settings.verifySameAccount === 'boolean' ? settings.verifySameAccount : config?.verifySameAccount === true,
      accountMismatch: config?.accountMismatch === 'block' ? 'block' : 'warn',
      listenEnabled: typeof settings.listenEnabled === 'boolean' ? settings.listenEnabled : config?.listenEnabled === true,
      listen: {
        host: typeof config?.listen?.host === 'string' && config.listen.host !== '' ? config.listen.host : '127.0.0.1',
        port: Number.isFinite(config?.listen?.port) ? config.listen.port : 34455,
        certPath: typeof config?.listen?.certPath === 'string' ? config.listen.certPath : '',
        keyPath: typeof config?.listen?.keyPath === 'string' ? config.listen.keyPath : '',
      },
      discovery: config?.discovery !== false,
    }
  }

  // ------------------------------------------------------------ peer secrets
  // A peer token is a bearer credential: the peer keeps only its digest and this
  // file keeps the plaintext used outbound. Splitting it from peers.json keeps a
  // shared peers document free of usable tokens.
  function readSecrets() {
    try {
      const parsed = JSON.parse(fs.readFileSync(secretsFile, 'utf8'))
      return isPlainObject(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  function writeSecrets(next) {
    fs.mkdirSync(root, { recursive: true })
    const tmp = secretsFile + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2))
    fs.renameSync(tmp, secretsFile)
    try {
      fs.chmodSync(secretsFile, 0o600)
    } catch {
      // Windows ACLs are already owner-only for the profile directory.
    }
  }
  /** Presence of any stored outbound secret, for the page's status chips. */
  function peerHasSecret(peerId) {
    const stored = readSecrets()[peerId]
    return Boolean(stored && (stored.token || stored.password || stored.privateKeyPath))
  }

  // ------------------------------------------------------------------ engine
  const endpoints = {}
  for (const [kind, factory] of Object.entries(TRANSPORTS)) {
    endpoints[kind] = (peer, context = {}) => {
      // Outbound secrets (token, password, passphrase) are merged in here, so an
      // endpoint factory never has to know where they are stored.
      const stored = readSecrets()[peer.peerId]
      const mirrorDir = context.mirrorDir ?? safeChildPath(root, 'mirrors', peer.peerId)
      if (!mirrorDir) throw new Error(`invalid peerId for storage path: ${String(peer.peerId)}`)
      return factory(stored ? { ...peer, ...stored } : peer, {
        shareId: context.shareId,
        mirrorDir,
      })
    }
  }

  // One mutable runtime-config object shared with the engine and the peer
  // server, so saved settings (listen switch, same-account check) apply to
  // subsequent calls without restarting the plugin.
  const runtimeConfig = readConfig()
  const refreshRuntimeConfig = () => Object.assign(runtimeConfig, readConfig())

  let sessionSync = null
  const engine = createEngine({
    store,
    config: runtimeConfig,
    endpoints,
    logger,
    deviceId: device.deviceId,
    deviceLabel: device.label,
    onSharePeer: async (context) => { if (sessionSync) await sessionSync.run(context) },
  })

  const server = createPeerServer({
    store, engine, config: runtimeConfig, logger, appVersion: VERSION,
    getWorkspaceOffers: async () => {
      const shares = store.readShares().shares
      const doc = loadGroupsDoc()
      return buildWorkspaceOffers({
        shares, workspaces: rawWorkspaces(),
        groupOf: (workspaceId) => groupForWorkspace(doc, workspaceId, shares)?.id ?? null,
      })
    },
    onBackgroundImport: async (input) => {
      if (!sessionSync) return input.result
      const origin = input.payload?.origin
      if (!origin || typeof origin.shareId !== 'string') return input.result
      const md = normalizeMappingsDoc(store.readMappings())
      const mapped = md.profiles?.[input.peer.peerId]?.shares?.[origin.shareId]
      const mappedShareId = mapped?.status === 'linked' && mapped.localShareId ? mapped.localShareId : origin.shareId
      const localShare = store.readShares().shares.find((entry) => entry.shareId === mappedShareId) ?? null
      let workspace = null
      const targetWorkspaceId = mapped?.status === 'linked' && mapped.localWorkspaceId ? mapped.localWorkspaceId : localShare?.workspaceId
      if (targetWorkspaceId) {
        const registry = serviceOf(ctx, 'workspaceRegistry')
        const raw = registry?.list?.().find((entry) => entry.id === targetWorkspaceId)
        if (raw) workspace = { workspaceId: raw.id, path: workspaceDirectory(registry, raw), title: raw.title }
      }
      return sessionSync.handleInbound({
        peer: input.peer, payload: input.payload, result: input.result, localShare, workspace,
        sessionData: serviceOf(ctx, 'sessionData'), archiveRoot,
      })
    },
  })
  const discovery = createDiscovery({ deviceId: device.deviceId, port: readConfig().listen.port, label: device.label, logger })

  let timer = null
  let serverState = { listening: false, host: null, port: null, tls: false, error: null }

  async function startServer() {
    const cfg = readConfig()
    if (!cfg.enabled) {
      serverState = { listening: false, host: null, port: null, tls: false, error: 'disabled' }
      return serverState
    }
    if (!cfg.listenEnabled) {
      serverState = { listening: false, host: null, port: null, tls: false, error: null }
      return serverState
    }
    try {
      const bound = await server.start({
        host: cfg.listen.host,
        port: cfg.listen.port,
        tls: cfg.listen.certPath && cfg.listen.keyPath ? { certPath: cfg.listen.certPath, keyPath: cfg.listen.keyPath } : null,
      })
      serverState = { listening: true, ...bound, error: null }
      if (cfg.discovery) discovery.start()
    } catch (error) {
      serverState = { listening: false, host: null, port: null, tls: false, error: String(error?.message ?? error) }
      logger.warn?.(`${name}: LAN service did not start (${serverState.error})`)
    }
    return serverState
  }

  /** Start or stop the LAN listener after the user flips `listenEnabled`. */
  async function applyListenPreference() {
    const cfg = readConfig()
    if (!cfg.enabled) {
      discovery.stop()
      if (server.listening) {
        try {
          await server.stop()
        } catch { /* already stopping */ }
      }
      serverState = { listening: false, host: null, port: null, tls: false, error: 'disabled' }
      return serverState
    }
    if (cfg.listenEnabled) {
      if (!serverState.listening) await startServer()
      else if (cfg.discovery && !discovery.running) discovery.start()
    } else {
      discovery.stop()
      if (server.listening) {
        try {
          await server.stop()
        } catch { /* already stopping */ }
      }
      serverState = { listening: false, host: null, port: null, tls: false, error: null }
    }
    return serverState
  }

  function startTimer() {
    if (timer) return
    const every = Math.max(10, readConfig().scanIntervalSeconds) * 1000
    timer = setInterval(() => {
      engine.cycle().catch((error) => logger.warn?.(`${name}: cycle failed (${error?.message ?? error})`))
    }, every)
    if (typeof timer.unref === 'function') timer.unref()
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      startServer().then(() => engine.cycle().catch(() => {}))
      startTimer()
      return () => {
        if (timer) {
          clearInterval(timer)
          timer = null
        }
        discovery.stop()
        closePairingWindows()
        server.stop().catch(() => {})
      }
    }, `${name}: sync engine`)
  } else {
    // Without an owning effect the plugin has no teardown, so it starts nothing;
    // every DSH profile provides one, and a bare test harness must not open ports.
    logger.warn?.(`${name}: no effect context, so the sync engine and LAN service stay off`)
  }

  // ------------------------------------------------------------- workspaces
  function listWorkspaces() {
    const registry = serviceOf(ctx, 'workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') return { available: false, workspaces: [] }
    try {
      return { available: true, workspaces: registry.list().map((workspace) => serializeWorkspace(workspace, registry)).filter(Boolean) }
    } catch (error) {
      return { available: false, workspaces: [], error: `workspaceRegistry.list failed: ${error?.message ?? error}` }
    }
  }

  function rawWorkspaces() {
    const registry = serviceOf(ctx, 'workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') return []
    try {
      return registry.list().map((workspace) => ({
        id: String(workspace.id ?? ''), path: workspaceDirectory(registry, workspace), title: String(workspace.title ?? ''),
        sessionIds: Array.isArray(workspace.sessionIds) ? [...workspace.sessionIds] : [],
      }))
    } catch {
      return []
    }
  }

  // ------------------------------------------------------------- partitions
  // v2 grouping lives in partitions.json and is the single durable truth. The
  // v1-shaped projection below keeps older callers working.

  /**
   * One-time data hand-over from the grouping dsh-homepage had saved in its
   * own settings file. No homepage API, plugin code or live dependency is
   * involved, and the file is never consulted again after a successful import
   * (the plugin's own partitions.json is the only truth from then on).
   */
  function legacyHomepageLayoutFile() {
    return path.join(home, 'storages', 'dsh-homepage', 'sidebar-layout.json')
  }

  function tryLegacyGroupingMigration(doc) {
    if (doc.legacyMigration || Object.keys(doc.groups ?? {}).length > 0) return { doc, migrated: false }
    let layout = null
    try {
      layout = JSON.parse(fs.readFileSync(legacyHomepageLayoutFile(), 'utf8'))
    } catch {
      return { doc, migrated: false }
    }
    const result = importLegacyHomepageLayout(doc, layout, {
      deviceId: device.deviceId,
      shares: store.readShares().shares,
      now: Date.now(),
    })
    if (!result.imported) return { doc, migrated: false }
    const now = new Date().toISOString()
    const next = {
      ...result.doc,
      legacyMigration: {
        from: 'dsh-homepage/sidebar-layout.json',
        at: now,
        groups: result.groupCount,
        members: result.memberCount,
      },
      updatedAt: now,
    }
    store.writePartitions(next)
    return { doc: next, migrated: true, groupCount: result.groupCount, memberCount: result.memberCount }
  }

  function loadGroupsDoc() {
    const raw = store.readPartitions()
    let doc
    if (isV2(raw)) {
      doc = raw
    } else {
      doc = migrateDoc(raw, { deviceId: device.deviceId, shares: store.readShares().shares })
      store.writePartitions(doc)
    }
    return tryWorkspaceExpandedTrueClearedMigration(tryLegacyWorkspaceViewMigration(tryLegacyGroupingMigration(doc).doc).doc).doc
  }

  /** One-time hand-over of the old homepage's explicit workspace expansion map. */
  function tryLegacyWorkspaceViewMigration(doc) {
    const marker = doc.view && doc.view.workspaceExpandedMigrated
    if (marker) return { doc, migrated: false }
    let expanded = null
    try {
      const layout = JSON.parse(fs.readFileSync(legacyHomepageLayoutFile(), 'utf8'))
      if (isPlainObject(layout?.view?.expanded)) expanded = layout.view.expanded
    } catch { /* missing or unreadable legacy file leaves the default-closed rule */ }
    const previous = isPlainObject(doc.view?.workspaceExpanded) ? doc.view.workspaceExpanded : {}
    const nextMap = { ...previous }
    let imported = 0
    if (expanded) {
      for (const [workspaceId, value] of Object.entries(expanded)) {
        if (typeof workspaceId === 'string' && workspaceId !== '' && typeof value === 'boolean') {
          nextMap[workspaceId] = value
          imported += 1
        }
      }
    }
    const next = {
      ...doc,
      view: {
        ...(isPlainObject(doc.view) ? doc.view : {}),
        workspaceExpanded: nextMap,
        workspaceExpandedMigrated: { from: 'dsh-homepage/sidebar-layout.json#view.expanded', at: new Date().toISOString(), imported },
      },
    }
    store.writePartitions(next)
    return { doc: next, migrated: imported > 0 }
  }

  /**
   * One-time cleanup of legacy pinned-open workspace expansion: drop every
   * explicit `true` (the accordion decides from holdsCurrent again) while
   * keeping explicit `false` (a deliberate user collapse still wins).
   */
  function tryWorkspaceExpandedTrueClearedMigration(doc) {
    const view = isPlainObject(doc.view) ? doc.view : {}
    if (view.workspaceExpandedTrueCleared) return { doc, migrated: false }
    const previous = isPlainObject(view.workspaceExpanded) ? view.workspaceExpanded : {}
    const nextMap = {}
    let cleared = 0
    let dropped = 0
    for (const [workspaceId, value] of Object.entries(previous)) {
      if (value === true) { cleared += 1; continue }
      if (value === false) { nextMap[workspaceId] = false; continue }
      dropped += 1
    }
    const next = {
      ...doc,
      view: {
        ...view,
        workspaceExpanded: nextMap,
        workspaceExpandedTrueCleared: { at: new Date().toISOString(), cleared, dropped },
      },
    }
    store.writePartitions(next)
    return { doc: next, migrated: cleared > 0 || dropped > 0 }
  }

  function saveSidebarPreferences(patch = {}) {
    if (!isPlainObject(patch)) return { ok: false, error: 'saveSidebarPreferences: an object patch is required' }
    const { workspaceExpanded, sidebarView: sidebarViewPatch } = patch
    if (workspaceExpanded === undefined) {
      // sidebarView-only patches are valid; fall through to the view validation below.
    } else if (!isPlainObject(workspaceExpanded)) {
      return { ok: false, error: 'saveSidebarPreferences: workspaceExpanded object is required' }
    }
    const doc = loadGroupsDoc()
    const nextView = { ...(isPlainObject(doc.view) ? doc.view : {}) }
    if (workspaceExpanded !== undefined) {
      const current = isPlainObject(doc.view?.workspaceExpanded) ? doc.view.workspaceExpanded : {}
      const next = { ...current }
      for (const [workspaceId, value] of Object.entries(workspaceExpanded)) {
        if (workspaceId === '') return { ok: false, error: 'saveSidebarPreferences: workspaceId is required' }
        if (typeof value !== 'boolean') return { ok: false, error: `saveSidebarPreferences: '${workspaceId}' must be boolean` }
        next[workspaceId] = value
      }
      nextView.workspaceExpanded = next
    }
    const sidebarView = normalizeSidebarView(doc.view?.sidebarView, sidebarViewPatch)
    if (sidebarView.error) return { ok: false, error: sidebarView.error }
    if (sidebarViewPatch !== undefined) nextView.sidebarView = sidebarView.view
    persistGroupsDoc({ ...doc, view: nextView })
    return {
      ok: true,
      workspaceExpanded: isPlainObject(nextView.workspaceExpanded) ? nextView.workspaceExpanded : {},
      sidebarView: sidebarView.view,
    }
  }

  function normalizeSidebarView(current, patch) {
    const base = {
      kyokiEnabled: true,
      groupBy: 'workspace',
      orderBy: 'updated',
      archivedFilter: 'default',
      overflowThreshold: DEFAULT_OVERFLOW_THRESHOLD,
    }
    const merged = { ...base }
    if (isPlainObject(current)) {
      for (const key of Object.keys(base)) {
        if (key === 'overflowThreshold') merged[key] = normalizeOverflowThreshold(current[key])
        else if (typeof current[key] === typeof base[key]) merged[key] = current[key]
      }
    }
    if (patch !== undefined) {
      if (!isPlainObject(patch)) return { error: 'saveSidebarPreferences: sidebarView must be an object' }
      for (const [key, value] of Object.entries(patch)) {
        if (!Object.hasOwn(base, key)) return { error: `saveSidebarPreferences: unknown sidebarView field '${key}'` }
        if (key === 'overflowThreshold') {
          merged[key] = normalizeOverflowThreshold(value)
          continue
        }
        if (typeof value !== typeof base[key]) return { error: `saveSidebarPreferences: sidebarView.${key} has the wrong type` }
        if (key === 'groupBy' && !['workspace', 'workspace-tree', 'flat'].includes(value)) return { error: `saveSidebarPreferences: invalid groupBy '${value}'` }
        if (key === 'orderBy' && !['manual', 'updated'].includes(value)) return { error: `saveSidebarPreferences: invalid orderBy '${value}'` }
        if (key === 'archivedFilter' && !['default', 'show', 'only'].includes(value)) return { error: `saveSidebarPreferences: invalid archivedFilter '${value}'` }
        merged[key] = value
      }
    }
    return { view: merged }
  }

  function addParentGroupTo({ groupId, title } = {}) {
    const doc = loadGroupsDoc()
    const result = addParentGroup(doc, String(groupId ?? ''), { title }, { deviceId: device.deviceId, now: Date.now() })
    if (!result.ok) return result
    const saved = persistGroupsDoc(result.doc)
    return {
      ok: true, newParentId: result.newParentId, groupId: result.groupId, parentId: result.parentId, order: result.order,
      tree: groupTreePayload(saved),
    }
  }

  function persistGroupsDoc(doc) {
    return store.writePartitions(doc)
  }

  function partitionsPayload() {
    const doc = loadGroupsDoc()
    return {
      ...projectLegacy(doc),
      v2: doc,
      migratedFrom: doc.legacyMigration?.from ?? null,
      migratedAt: doc.legacyMigration?.at ?? null,
    }
  }

  /** One consistent snapshot for the tree view. */
  async function buildTree() {
    const cfg = readConfig()
    const registry = listWorkspaces()
    const partitionsDoc = loadGroupsDoc()

    const sharesDoc = store.readShares()
    const organized = organize(partitionsDoc)
    const mappingDoc = normalizeMappingsDoc(store.readMappings())
    const aliveGroupIds = new Set(organized.groups.map((group) => group.id))
    const hiddenGroups = new Set()
    const titleAlias = new Map()
    const mappedShareGroup = new Map()
    for (const [peerId, profile] of Object.entries(mappingDoc.profiles ?? {})) {
      const offers = mappingDoc.peerOffers?.[peerId] ?? {}
      for (const [remoteGroupId, mapping] of Object.entries(profile?.groups ?? {})) {
        if (!mapping?.localGroupId || !aliveGroupIds.has(mapping.localGroupId)) continue
        if (mapping.localGroupId !== remoteGroupId) hiddenGroups.add(remoteGroupId)
        if (mapping.aliasMode === 'remote') {
          const offerTitle = (offers.groups ?? []).find((entry) => entry.id === remoteGroupId)?.title
          const label = mapping.aliasLabel || offerTitle
          if (label) titleAlias.set(mapping.localGroupId, label)
        }
      }
      for (const [remoteShareId, mapping] of Object.entries(profile?.shares ?? {})) {
        if (mapping?.status === 'linked' && mapping.localGroupId && aliveGroupIds.has(mapping.localGroupId)) {
          mappedShareGroup.set(mapping.localShareId || remoteShareId, mapping.localGroupId)
        }
      }
      for (const offer of offers.workspaces ?? []) {
        const mapping = profile?.groups?.[offer.groupId]
        if (mapping?.localGroupId && aliveGroupIds.has(mapping.localGroupId)) mappedShareGroup.set(offer.shareId, mapping.localGroupId)
      }
    }
    const groups = organized.groups.filter((group) => !hiddenGroups.has(group.id)).map((group) => ({
      id: group.id,
      title: titleAlias.get(group.id) || group.title,
      color: group.color ?? null,
      icon: group.icon ?? null,
      order: group.order ?? 0,
      collapsed: Boolean(group.collapsed),
      parentId: group.parentId ?? null,
      origin: group.origin ?? { kind: 'local', key: null },
    }))
    const groupSource = groups.length === 0 ? 'none' : 'local'
    const accountInfo = await getAccountInfo(ctx)

    const shareByWorkspace = new Map(
      sharesDoc.shares.filter((share) => share.workspaceId).map((share) => [share.workspaceId, share.shareId]),
    )
    const engineStatus = engine.status()
    const healthByShare = new Map(engineStatus.shares.map((health) => [health.shareId, health]))
    const metaByPeer = new Map((engineStatus.metadata ?? []).map((meta) => [meta.peerId, meta]))

    const capped = (list, limit = 500) => ({
      items: list.slice(0, limit),
      truncated: list.length > limit,
    })

    const workspaces = registry.workspaces.map((workspace) => ({
      ...workspace,
      group: mappedShareGroup.get(shareByWorkspace.get(workspace.id)) ?? groupForWorkspace(partitionsDoc, workspace.id, sharesDoc.shares)?.id ?? null,
      shareId: shareByWorkspace.get(workspace.id) ?? null,
    }))

    const shares = sharesDoc.shares.map((share) => ({
      ...share,
      group: mappedShareGroup.get(share.shareId) ?? groupForShare(partitionsDoc, share.shareId)?.id ?? null,
      health: healthByShare.get(share.shareId) ?? null,
    }))

    const peers = store.readPeers().peers.map((peer) => ({
      ...peer,
      address: peer.url || peer.root || [peer.host, peer.port].filter(Boolean).join(':') || '',
      hasToken: peerHasSecret(peer.peerId),
      meta: metaByPeer.get(peer.peerId) ?? null,
    }))

    const conflictsPending = engineStatus.conflicts.slice(-20)
    const mappings = engine.pendingMappings()
    const wsCapped = capped(workspaces)
    const shareCapped = capped(shares)
    const peerCapped = capped(peers)

    return {
      ok: true,
      at: Date.now(),
      version: VERSION,
      enabled: cfg.enabled,
      device: { deviceId: device.deviceId, label: device.label },
      listening: serverState,
      discovering: discovery.running,
      account: accountInfo.signedIn ? 'signed-in' : (accountInfo.available ? 'signed-out' : 'unavailable'),
      accountInfo: publicAccount(accountInfo),
      sameAccountRequired: cfg.verifySameAccount,
      verification: verificationView(cfg, accountInfo),
      groupSource,
      migratedFrom: partitionsDoc.legacyMigration?.from ?? null,
      migratedAt: partitionsDoc.legacyMigration?.at ?? null,
      workspaceExpanded: isPlainObject(partitionsDoc.view?.workspaceExpanded) ? { ...partitionsDoc.view.workspaceExpanded } : {},
      sidebarView: normalizeSidebarView(partitionsDoc.view?.sidebarView).view,
      groups,
      workspaces: wsCapped.items,
      shares: shareCapped.items,
      peers: peerCapped.items,
      registryAvailable: registry.available !== false,
      counts: {
        queueDepth: engineStatus.queueDepth,
        conflicts: engineStatus.conflicts.length,
        mappingsPending: mappings.length,
        shares: sharesDoc.shares.length,
        sharesEnabled: sharesDoc.shares.filter((share) => share.syncEnabled !== false).length,
        peers: peers.length,
        peersEnabled: peers.filter((peer) => peer.enabled !== false).length,
      },
      conflictsPending,
      mappingsPending: mappings,
      bulkDeletes: (engineStatus.pendingBulkDeletes ?? []).slice(0, 20),
      queue: engineStatus.queue,
      recentConflicts: engineStatus.recentConflicts.slice(-20),
      truncated: {
        workspaces: wsCapped.truncated,
        shares: shareCapped.truncated,
        peers: peerCapped.truncated,
      },
    }
  }

  /** Lazy one-level directory listing of a share, with resolved rule modes. */
  async function shareDirs({ shareId, dir } = {}) {
    const id = typeof shareId === 'string' ? shareId.trim() : ''
    if (id === '') return { ok: false, error: 'shareDirs: shareId is required' }
    const share = store.readShares().shares.find((entry) => entry.shareId === id)
    if (!share) return { ok: false, error: `shareDirs: no share '${id}'` }
    const raw = typeof dir === 'string' ? dir : ''
    if (raw.startsWith('/') || raw.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(raw) || raw.split(/[\\/]/).includes('..')) {
      return { ok: false, error: 'shareDirs: dir must stay inside the share' }
    }
    const rel = normalizeRel(raw)
    let listing
    try {
      listing = fs.readdirSync(resolveInside(share.rootPath, rel === '' ? '.' : rel), { withFileTypes: true })
    } catch {
      return { ok: true, shareId: id, dir: rel, dirs: [], unreadable: true, truncated: false, at: Date.now() }
    }
    const isExcluded = createExcluder({ excludes: share.excludes ?? [], includeGit: Boolean(share.includeGit) })
    const dirs = []
    for (const entry of listing) {
      if (!entry.isDirectory()) continue
      if (entry.isSymbolicLink()) continue
      const childRel = rel === '' ? entry.name : rel + '/' + entry.name
      if (isExcluded(childRel, true)) continue
      const resolved = resolveWithSource(share.rules ?? {}, childRel)
      dirs.push({ name: entry.name, rel: childRel, mode: resolved.mode, ruleSource: resolved.source })
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name))
    const truncated = dirs.length > 500
    return { ok: true, shareId: id, dir: rel, dirs: dirs.slice(0, 500), unreadable: false, truncated, at: Date.now() }
  }

  /** Write one hierarchical rule on a share. */
  async function setTreeRule({ shareId, rel, mode } = {}) {
    const id = typeof shareId === 'string' ? shareId.trim() : ''
    if (id === '') return { ok: false, error: 'setTreeRule: shareId is required' }
    if (!RULE_MODES.includes(mode)) {
      return { ok: false, error: `setTreeRule: mode must be one of ${RULE_MODES.join(', ')}` }
    }
    const share = store.readShares().shares.find((entry) => entry.shareId === id)
    if (!share) return { ok: false, error: `setTreeRule: no share '${id}'` }
    const raw = typeof rel === 'string' ? rel : ''
    if (raw.startsWith('/') || raw.split(/[\\/]/).includes('..')) {
      return { ok: false, error: 'setTreeRule: rel must stay inside the share' }
    }
    const target = normalizeRel(raw)
    const rules = setRule(share.rules ?? {}, target, mode)
    const saved = saveShare({ shareId: id, rules })
    if (!saved.ok) return saved
    return { ok: true, shareId: id, rel: target, mode, rules: saved.share.rules }
  }

  function savePartitions(patch) {
    if (!isPlainObject(patch)) return { ok: false, error: 'savePartitions: an object patch is required' }
    if (patch.groups !== undefined && !Array.isArray(patch.groups)) return { ok: false, error: 'savePartitions: groups must be an array' }
    if (patch.members !== undefined && !isPlainObject(patch.members)) return { ok: false, error: 'savePartitions: members must be an object' }
    if (patch.view !== undefined && !isPlainObject(patch.view)) return { ok: false, error: 'savePartitions: view must be an object' }
    const doc = loadGroupsDoc()
    const result = applyLegacyPatch(doc, patch, { deviceId: device.deviceId, now: Date.now() })
    if (!result.ok) return { ok: false, error: result.error }
    const saved = persistGroupsDoc(result.doc)
    return { ok: true, partitions: projectLegacy(saved) }
  }

  // ------------------------------------------------------ v2 group operations

  function groupTreePayload(doc) {
    const organized = organize(doc)
    return {
      groups: organized.groups.map((group) => ({
        id: group.id, title: group.title, color: group.color ?? null, icon: group.icon ?? null,
        order: group.order ?? 0, collapsed: Boolean(group.collapsed), parentId: group.parentId ?? null,
        origin: group.origin ?? { kind: 'local', key: null },
      })),
      members: organized.members,
      workspaceMembers: organized.workspaceMembers,
      orphans: organized.orphans,
      lamport: doc.lamport ?? 0,
    }
  }

  /** Explicit trigger for the one-time legacy grouping hand-over. */
  function migrateLegacyGrouping() {
    const doc = loadGroupsDoc()
    const migration = doc.legacyMigration
    if (!migration) return { ok: false, error: 'no legacy grouping data to migrate' }
    return { ok: true, groups: migration.groups, members: migration.members, migratedAt: migration.at, tree: groupTreePayload(doc) }
  }

  function saveGroup({ groupId, patch, title, parentId, color, icon, order } = {}) {
    const doc = loadGroupsDoc()
    const payload = isPlainObject(patch) ? patch : { title, parentId, color, icon, order }
    let result
    if (typeof groupId === 'string' && groupId !== '') result = updateGroup(doc, groupId, payload, { deviceId: device.deviceId, now: Date.now() })
    else result = addGroup(doc, payload, { deviceId: device.deviceId, now: Date.now() })
    if (!result.ok) return result
    const saved = persistGroupsDoc(result.doc)
    return { ok: true, groupId: result.groupId, tree: groupTreePayload(saved) }
  }

  function removeGroup(groupId) {
    const id = typeof groupId === 'string' ? groupId.trim() : ''
    if (id === '') return { ok: false, error: 'removeGroup: groupId is required' }
    const doc = loadGroupsDoc()
    const result = deleteGroup(doc, id, { deviceId: device.deviceId, now: Date.now() })
    if (!result.ok) return result
    const saved = persistGroupsDoc(result.doc)
    return { ok: true, removed: id, tree: groupTreePayload(saved) }
  }

  function assignToGroup({ kind, key, groupId } = {}) {
    const doc = loadGroupsDoc()
    const target = String(key ?? '')
    const now = Date.now()
    // A workspace registered as a share is grouped through its synced share
    // record. Accepting the workspace id here as well keeps older callers from
    // writing a local member that groupForWorkspace would never read.
    const share = kind === 'workspace'
      ? store.readShares().shares.find((entry) => entry.workspaceId === target)
      : null
    if (kind === 'workspace' && !share) {
      const result = assignWorkspace(doc, target, groupId ?? null, { deviceId: device.deviceId, now })
      if (!result.ok) return result
      const saved = persistGroupsDoc(result.doc)
      return { ok: true, changed: result.changed, tree: groupTreePayload(saved) }
    }
    const shareId = share ? share.shareId : target
    const bound = store.readShares().shares.find((entry) => entry.shareId === shareId)
    const result = assignShare(doc, shareId, groupId ?? null, { deviceId: device.deviceId, now })
    if (!result.ok) return result
    let nextDoc = result.doc
    let changed = result.changed
    if (bound && bound.workspaceId) {
      const mirror = assignWorkspace(nextDoc, bound.workspaceId, groupId ?? null, { deviceId: device.deviceId, now, source: 'local' })
      if (mirror.ok) {
        nextDoc = mirror.doc
        changed = changed || mirror.changed
      }
    }
    const saved = persistGroupsDoc(nextDoc)
    return { ok: true, changed, tree: groupTreePayload(saved) }
  }

  function moveGroupTo({ groupId, parentId = null, beforeId = null } = {}) {
    const doc = loadGroupsDoc()
    const result = moveGroup(doc, String(groupId ?? ''), { parentId, beforeId }, { deviceId: device.deviceId, now: Date.now() })
    if (!result.ok) return result
    const saved = persistGroupsDoc(result.doc)
    return { ok: true, changed: result.changed, groupId: result.groupId, parentId: result.parentId, order: result.order, tree: groupTreePayload(saved) }
  }

  /** Candidate roots for sharing a group, with explicit validation. */
  function groupShareCandidate(groupId) {
    const doc = loadGroupsDoc()
    const group = doc.groups[groupId]
    if (!group || group.deleted) return { ok: false, error: `no group '${groupId}'` }
    const registry = listWorkspaces()
    const subtree = new Set([groupId])
    let grew = true
    while (grew) {
      grew = false
      for (const entry of Object.values(doc.groups ?? {})) {
        if (!entry || entry.deleted || subtree.has(entry.id)) continue
        if (entry.parentId && subtree.has(entry.parentId)) {
          subtree.add(entry.id)
          grew = true
        }
      }
    }
    const shares = store.readShares().shares
    const paths = []
    const seenPaths = new Set()
    const addPath = (value) => {
      if (typeof value !== 'string' || value === '') return
      const key = process.platform === 'win32' ? value.toLowerCase() : value
      if (seenPaths.has(key)) return
      seenPaths.add(key)
      paths.push(value)
    }
    for (const workspace of registry.workspaces) {
      const parent = groupForWorkspace(doc, workspace.id, shares)
      if (parent && subtree.has(parent.id)) addPath(workspace.path)
    }
    for (const share of shares) {
      if (!share || share.workspaceId) continue
      const parent = groupForShare(doc, share.shareId)
      if (parent && subtree.has(parent.id)) addPath(share.rootPath)
    }
    if (paths.length === 0) return { ok: false, error: 'this group has no workspace with a known path' }
    const candidate = commonParentCandidate(paths)
    if (!candidate) return { ok: false, error: 'these workspaces share no usable common parent; register them as separate directories instead' }
    const existingRoots = store.readShares().shares.map((share) => share.rootPath).filter(Boolean)
    const validation = validateShareRoot(candidate, [])
    if (!validation.ok) return { ok: false, error: validation.error }
    const overlapsExisting = existingRoots.some((root) => commonParentCandidate([root, validation.realPath]) === validation.realPath || commonParentCandidate([root, validation.realPath]) === root)
    return { ok: true, candidate: validation.realPath, workspaceCount: paths.length, groupIds: [...subtree], overlapsExisting }
  }

  // ----------------------------------------------------------------- shares
  function normalizeShare(input, existing) {
    if (!isPlainObject(input)) return { error: 'share: an object is required' }
    const rootPath = typeof input.rootPath === 'string' ? input.rootPath.trim() : ''
    if (rootPath === '' && !existing) return { error: 'share: rootPath is required' }
    const mode = input.mode ?? existing?.mode ?? 'send-receive'
    if (!SHARE_MODES.includes(mode)) return { error: `share: mode must be one of ${SHARE_MODES.join(', ')}` }
    const sessionSyncMode = input.sessionSyncMode ?? existing?.sessionSyncMode ?? 'files'
    if (!['files', 'all', 'selected'].includes(sessionSyncMode)) return { error: 'share: sessionSyncMode must be files, all or selected' }
    const sessionSyncIds = input.sessionSyncIds !== undefined
      ? (Array.isArray(input.sessionSyncIds) ? [...new Set(input.sessionSyncIds.filter((id) => typeof id === 'string' && id.trim() !== '').map((id) => id.trim()))] : null)
      : existing?.sessionSyncIds ?? []
    if (sessionSyncIds === null) return { error: 'share: sessionSyncIds must be an array' }
    const now = Date.now()
    const requestedShareId = typeof input.shareId === 'string' ? input.shareId.trim() : ''
    if (requestedShareId !== '' && !isSafeId(requestedShareId)) return { error: 'share: invalid shareId' }
    const shareId = requestedShareId !== '' ? requestedShareId : existing?.shareId ?? crypto.randomUUID()
    if (!isSafeId(shareId)) return { error: 'share: invalid shareId' }
    return {
      shareId,
      title: String(input.title ?? existing?.title ?? (rootPath ? path.basename(rootPath) : shareId)),
      rootPath: rootPath || existing.rootPath,
      mode,
      syncEnabled: input.syncEnabled === undefined ? existing?.syncEnabled !== false : Boolean(input.syncEnabled),
      workspaceId: typeof input.workspaceId === 'string' ? input.workspaceId : existing?.workspaceId ?? null,
      rules: pruneRules(input.rules ?? existing?.rules ?? {}),
      excludes: Array.isArray(input.excludes ?? existing?.excludes)
        ? (input.excludes ?? existing.excludes).filter((entry) => typeof entry === 'string' && entry.trim() !== '')
        : [],
      includeGit: Boolean(input.includeGit ?? existing?.includeGit),
      peers: Array.isArray(input.peers ?? existing?.peers)
        ? (input.peers ?? existing.peers).filter(isPlainObject).map((entry) => ({
            peerId: String(entry.peerId ?? ''),
            direction: PEER_DIRECTIONS.includes(entry.direction) ? entry.direction : 'both',
          })).filter((entry) => entry.peerId !== '')
        : [],
      sessionSyncMode,
      sessionSyncIds,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
  }

  function saveShare(input) {
    const doc = store.readShares()
    const index = doc.shares.findIndex((share) => share.shareId === input?.shareId)
    const share = normalizeShare(input, index === -1 ? null : doc.shares[index])
    if (share.error) return { ok: false, error: share.error }
    if (index === -1) doc.shares.push(share)
    else doc.shares[index] = share
    store.writeShares(doc)
    // A workspace that was already grouped keeps that grouping when it becomes
    // a share; the local workspace grouping is copied to the synced share key.
    if (share.workspaceId) {
      try {
        const groupsDoc = loadGroupsDoc()
        const carried = ensureWorkspaceGroupingOnShare(groupsDoc, share, { deviceId: device.deviceId, now: Date.now() })
        if (carried.changed) persistGroupsDoc(carried.doc)
      } catch (error) {
        logger.warn?.(`${name}: carrying grouping onto share failed (${error?.message ?? error})`)
      }
    }
    return { ok: true, share }
  }

  function removeShare(shareId) {
    const id = typeof shareId === 'string' ? shareId.trim() : ''
    if (id === '') return { ok: false, error: 'removeShare: shareId is required' }
    if (!isSafeId(id)) return { ok: false, error: 'removeShare: invalid shareId' }
    const doc = store.readShares()
    const before = doc.shares.length
    const removedShare = doc.shares.find((share) => share.shareId === id) ?? null
    doc.shares = doc.shares.filter((share) => share.shareId !== id)
    if (doc.shares.length === before) return { ok: false, error: `removeShare: no share '${id}'` }
    store.writeShares(doc)
    if (removedShare && removedShare.workspaceId) {
      try {
        const groupsDoc = loadGroupsDoc()
        const member = groupsDoc.members?.[id]
        const effective = member && !member.deleted ? (member.groupId ?? null) : null
        const frozen = assignWorkspace(groupsDoc, removedShare.workspaceId, effective, { deviceId: device.deviceId, now: Date.now(), source: 'local' })
        if (frozen.ok && frozen.changed) persistGroupsDoc(frozen.doc)
      } catch (error) {
        logger.warn?.(`${name}: freezing workspace grouping after share removal failed (${error?.message ?? error})`)
      }
    }
    engine.queue.dropWhere((entry) => entry.shareId === id)
    const shareDir = safeChildPath(root, 'shares', id)
    if (shareDir) fs.rmSync(shareDir, { recursive: true, force: true })
    return { ok: true, removed: id }
  }

  // ------------------------------------------------------------------ peers
  function normalizePeer(input, existing) {
    if (!isPlainObject(input)) return { error: 'peer: an object is required' }
    const kind = input.kind ?? existing?.kind ?? 'local-path'
    if (!Object.hasOwn(TRANSPORTS, kind)) {
      return { error: `peer: kind must be one of ${Object.keys(TRANSPORTS).join(', ')}` }
    }
    const requestedPeerId = typeof input.peerId === 'string' ? input.peerId.trim() : ''
    if (requestedPeerId !== '' && !isSafeId(requestedPeerId)) return { error: 'peer: invalid peerId' }
    const peerId = requestedPeerId !== '' ? requestedPeerId : existing?.peerId ?? crypto.randomUUID()
    if (!isSafeId(peerId)) return { error: 'peer: invalid peerId' }
    const record = {
      peerId,
      kind,
      label: String(input.label ?? existing?.label ?? peerId),
      enabled: input.enabled === undefined ? existing?.enabled !== false : Boolean(input.enabled),
      updatedAt: Date.now(),
    }
    for (const field of TRANSPORT_FIELDS[kind]) {
      // Secret fields (tokens, passwords, keys) never land in peers.json; they
      // are written to the secrets file by savePeer and read back at use time.
      if (field.secret) continue
      const value = input[field.name] ?? existing?.[field.name] ?? (field.name === 'port' ? 22 : '')
      record[field.name] = typeof value === 'number' ? value : String(value ?? '')
    }
    // A peer with no address cannot ever sync; refuse it at the boundary rather
    // than storing a row that fails on every pass. A secret required flag is
    // satisfied by an existing stored secret, so an edit need not resend it.
    const missing = TRANSPORT_FIELDS[kind]
      .filter((field) => field.required && !field.secret)
      .filter((field) => String(record[field.name] ?? '').trim() === '')
      .map((field) => field.name)
    if (missing.length > 0) {
      return { error: `peer: ${missing.join(', ')} required for a ${kind} endpoint` }
    }
    return { peerId, record }
  }

  function savePeer(input) {
    const doc = store.readPeers()
    const index = doc.peers.findIndex((peer) => peer.peerId === input?.peerId)
    const normalized = normalizePeer(input, index === -1 ? null : doc.peers[index])
    if (normalized.error) return { ok: false, error: normalized.error }
    const existing = index === -1 ? null : doc.peers[index]

    // Secrets go to their own file: a token is kept only as a digest beside the
    // record (for inbound authentication), and a password or key is stored for
    // outbound use only.
    let tokenDigest = existing?.tokenDigest ?? null
    const secrets = readSecrets()
    const stored = { ...(secrets[normalized.peerId] ?? {}) }
    let secretsChanged = false
    for (const field of TRANSPORT_FIELDS[normalized.record.kind]) {
      if (!field.secret) continue
      const plaintext = typeof input?.[field.name] === 'string' ? input[field.name].trim() : ''
      if (plaintext === '') continue
      stored[field.name] = plaintext
      secretsChanged = true
      if (field.name === 'token') tokenDigest = hashText(plaintext)
    }
    if (secretsChanged) {
      stored.at = Date.now()
      secrets[normalized.peerId] = stored
      writeSecrets(secrets)
    }
    const record = { ...normalized.record, tokenDigest }
    if (index === -1) doc.peers.push(record)
    else doc.peers[index] = record
    store.writePeers(doc)
    return { ok: true, peer: record }
  }

  function removePeer(peerId) {
    const id = typeof peerId === 'string' ? peerId.trim() : ''
    if (id === '') return { ok: false, error: 'removePeer: peerId is required' }
    if (!isSafeId(id)) return { ok: false, error: 'removePeer: invalid peerId' }
    const doc = store.readPeers()
    const before = doc.peers.length
    doc.peers = doc.peers.filter((peer) => peer.peerId !== id)
    if (doc.peers.length === before) return { ok: false, error: `removePeer: no peer '${id}'` }
    store.writePeers(doc)
    const secrets = readSecrets()
    delete secrets[id]
    writeSecrets(secrets)
    engine.queue.dropWhere((entry) => entry.peerId === id)
    const mirrorDir = safeChildPath(root, 'mirrors', id)
    if (mirrorDir) fs.rmSync(mirrorDir, { recursive: true, force: true })
    return { ok: true, removed: id }
  }

  // ---------------------------------------------------------------- pairing
  function publicAccount(info) {
    if (!info) return null
    return { available: info.available, signedIn: info.signedIn, status: info.status, hasIdentity: info.hasIdentity === true, name: info.name ?? null, contact: info.contact ?? null }
  }

  function verificationView(cfg, account) {
    const requested = cfg.verifySameAccount === true
    const ready = account?.status === 'ready'
    const reasons = {
      'signed-out': '同账号校验需要先登录 DeepSeek 账号，但本机尚未登录。',
      'identity-missing': '已保存登录凭据，但未取得 DeepSeek 账号 ID，无法生成账号指纹。',
      unavailable: '宿主没有提供 DeepSeek 账号服务，无法进行同账号校验。', error: '读取 DeepSeek 账号状态失败，暂时无法进行同账号校验。', timeout: '读取 DeepSeek 账号状态超时。',
    }
    return {
      requested, required: requested && ready, ready,
      fingerprintAvailable: account?.hasIdentity === true,
      reason: requested && !ready ? (reasons[account?.status] ?? '账号身份尚未就绪。') : null,
    }
  }

  function blockedAccountError(account) {
    const reason = verificationView({ verifySameAccount: true }, account).reason
    return { ok: false, code: 'same-account-unavailable', error: `${reason}可关闭同账号校验后仅用配对码配对。`, account: publicAccount(account), canDisable: true }
  }

  async function openPairing() {
    const cfg = readConfig()
    if (cfg.enabled && cfg.listenEnabled && !serverState.listening) {
      return {
        ok: false, code: serverState.error ? 'listener-error' : 'listener-off',
        error: serverState.error ? `局域网监听未就绪：${serverState.error}` : '局域网监听尚未开启，请先开启监听。',
        listen: { ...serverState }, canRetry: true,
      }
    }
    let account = null
    if (cfg.verifySameAccount) {
      account = await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
      if (account.status !== 'ready') {
        return { ...blockedAccountError(account), listen: { ...serverState }, verification: verificationView(cfg, account) }
      }
    }
    // Device-level pairing: no share or workspace takes part. Only one code may
    // be live at a time; issuing a new one revokes every earlier pending code.
    closePairingWindows()
    const window = openPairingWindow({
      expectedFingerprint: account?.userId ? (code) => accountFingerprint({ userId: account.userId, code }) : null,
    })
    const fingerprint = account?.userId ? accountFingerprint({ userId: account.userId, code: window.code }) : null
    return {
      ok: true,
      code: window.code,
      expiresAt: window.expiresAt,
      listen: serverState,
      accountFingerprint: fingerprint,
      account: publicAccount(account),
      verification: {
        ...verificationView(cfg, account), available: Boolean(fingerprint),
        reason: cfg.verifySameAccount || account ? null : '账号指纹按需读取；若尚未登录或未取到账号 ID，则无法生成。',
      },
      sameAccountRequired: cfg.verifySameAccount,
    }
  }

  async function pairingStatus() {
    const cfg = readConfig()
    const info = await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
    return {
      ok: true, listen: { ...serverState }, listenEnabled: cfg.listenEnabled,
      account: publicAccount(info), verification: verificationView(cfg, info),
      sameAccountRequired: cfg.verifySameAccount,
    }
  }

  async function pairingFingerprint({ code, preview = false } = {}) {
    const value = typeof code === 'string' ? code.trim() : ''
    if (value === '') return { ok: false, code: 'code-required', error: 'a pairing code is required' }
    if (!preview && !isPairingCodeActive(value)) return { ok: false, code: 'pairing-expired', error: 'that pairing code is no longer active' }
    const info = await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
    if (info.status !== 'ready') {
      return { ok: false, code: 'fingerprint-unavailable', accountStatus: info.status, reason: verificationView({ verifySameAccount: true }, info).reason, account: publicAccount(info) }
    }
    return { ok: true, accountFingerprint: accountFingerprint({ userId: info.userId, code: value }), account: publicAccount(info) }
  }

  async function claimPairing({ url, code, label, peerId, fingerprint } = {}) {
    const target = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : ''
    if (target === '' || typeof code !== 'string' || code === '') {
      return { ok: false, error: 'claimPairing: url and code are required' }
    }
    const cfg = readConfig()
    const peerFingerprint = typeof fingerprint === 'string' && fingerprint.trim() !== '' ? fingerprint.trim() : null
    let account
    if (cfg.verifySameAccount) {
      account = await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
      if (account.status !== 'ready') {
        return { ok: false, code: 'same-account-unavailable', error: verificationView(cfg, account).reason, account: publicAccount(account), canDisable: true }
      }
      if (!peerFingerprint) {
        return { ok: false, code: 'fingerprint-required', error: 'claimPairing: the peer account fingerprint is required when verifySameAccount is enabled' }
      }
    } else {
      try {
        account = await getAccountInfo(ctx, { withProfile: false, timeoutMs: 1500 })
      } catch {
        account = null
      }
    }
    const ownFingerprint = account?.status === 'ready' ? accountFingerprint({ userId: account.userId ?? '', code }) : null
    if (cfg.verifySameAccount) {
      const verdict = judgeFingerprint({ required: true, expected: ownFingerprint, received: peerFingerprint })
      if (!verdict.allowed) {
        const codeName = ownFingerprint === null ? 'account-unavailable' : !peerFingerprint ? 'fingerprint-required' : 'fingerprint-mismatch'
        return { ok: false, code: codeName, error: `pairing refused: ${verdict.reason}` }
      }
    } else if (ownFingerprint && peerFingerprint && ownFingerprint !== peerFingerprint) {
      return { ok: false, code: 'fingerprint-mismatch', error: 'pairing refused: the host fingerprint does not match this account' }
    }

    let response
    try {
      let advertisedUrl = ''
      if (serverState.listening && serverState.port) {
        try {
          const targetUrl = new URL(target)
          const hostName = targetUrl.hostname.includes(':') ? `[${targetUrl.hostname}]` : targetUrl.hostname
          advertisedUrl = `${serverState.tls ? 'https' : 'http'}://${hostName}:${serverState.port}`
        } catch { advertisedUrl = '' }
      }
      response = await fetch(target + '/relay/peer/pair', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          peerId: device.deviceId,
          label: label ?? device.label,
          ...(advertisedUrl ? { url: advertisedUrl } : {}),
          fingerprint: ownFingerprint,
        }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch (error) {
      return { ok: false, error: `pairing request failed: ${error?.message ?? error}` }
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      return { ok: false, error: `pairing refused by the peer (HTTP ${response.status}) ${detail.slice(0, 200)}` }
    }
    const payload = await response.json()
    const saved = savePeer({
      kind: 'lan',
      label: label ?? payload.peerId,
      url: target,
      token: payload.token,
      peerId,
    })
    if (!saved.ok) return saved
    return {
      ok: true,
      peer: saved.peer,
      warning: payload.warning ?? null,
      sameAccount: payload.sameAccount ?? null,
    }
  }

  // ---------------------------------------------------------------- engine api
  /** Persist plugin-owned settings (do not rewrite the profile's config file). */
  async function saveSettings(patch = {}) {
    if (!isPlainObject(patch)) return { ok: false, error: 'saveSettings: an object is required' }
    const next = { ...readSettings() }
    let account = null
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') return { ok: false, error: 'enabled must be a boolean' }
      next.enabled = patch.enabled
    }
    if (patch.verifySameAccount !== undefined) {
      if (typeof patch.verifySameAccount !== 'boolean') return { ok: false, error: 'verifySameAccount must be a boolean' }
      if (patch.verifySameAccount) {
        account = await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
        if (account.status !== 'ready') {
          const cfgBefore = readConfig()
          return { ...blockedAccountError(account), verifySameAccount: cfgBefore.verifySameAccount, verification: verificationView(cfgBefore, account) }
        }
      }
      next.verifySameAccount = patch.verifySameAccount
    }
    if (patch.listenEnabled !== undefined) {
      if (typeof patch.listenEnabled !== 'boolean') return { ok: false, error: 'listenEnabled must be a boolean' }
      next.listenEnabled = patch.listenEnabled
    }
    writeSettings(next)
    refreshRuntimeConfig()
    clearAccountCache()
    if (patch.listenEnabled !== undefined || patch.enabled !== undefined) await applyListenPreference()
    const cfg = readConfig()
    const info = account ?? await getAccountInfo(ctx, { force: true, withProfile: true, timeoutMs: 2500 })
    return {
      ok: true,
      enabled: cfg.enabled,
      verifySameAccount: cfg.verifySameAccount,
      listenEnabled: cfg.listenEnabled,
      listening: serverState,
      account: publicAccount(info),
      verification: verificationView(cfg, info),
    }
  }

  async function archiveAllSessions({ workspaceId } = {}) {
    const id = typeof workspaceId === 'string' ? workspaceId.trim() : ''
    if (id === '') return { ok: false, error: 'archiveAllSessions: workspaceId is required' }
    const registry = serviceOf(ctx, 'workspaceRegistry')
    if (!registry || typeof registry.archiveAllSessions !== 'function') {
      return { ok: false, error: 'archiveAllSessions: workspaceRegistry does not support archiving all sessions' }
    }
    try {
      const archived = await registry.archiveAllSessions(id)
      if (archived === undefined) return { ok: false, error: `archiveAllSessions: no workspace '${id}'` }
      const sessionIds = Array.isArray(archived) ? [...archived] : []
      return { ok: true, archivedCount: sessionIds.length, sessionIds }
    } catch (error) {
      return {
        ok: false,
        error: String(error?.message ?? error),
        ...(typeof error?.code === 'string' ? { code: error.code } : {}),
        ...(typeof error?.name === 'string' ? { name: error.name } : {}),
      }
    }
  }

  async function syncNow({ shareId } = {}) {
    const cfg = readConfig()
    if (!cfg.enabled) return { ok: true, ran: false, reason: 'disabled', status: engine.status() }
    if (shareId) {
      const share = store.readShares().shares.find((entry) => entry.shareId === shareId)
      if (!share) return { ok: false, error: `syncNow: no share '${shareId}'` }
      if (share.syncEnabled === false) return { ok: true, ran: false, reason: 'disabled', status: engine.status() }
    }
    // cycle() returns immediately when a pass is already running. Checking the
    // observable state first lets the UI say "busy" instead of reporting a run
    // that never started. No await sits between this check and cycle().
    if (engine.status().state === 'syncing') return { ok: true, ran: false, reason: 'busy', status: engine.status() }
    await engine.cycle({ shareIds: shareId ? [shareId] : null })
    return { ok: true, ran: true, status: engine.status() }
  }

  async function resolveConflict({ shareId, peerId, rel, decision } = {}) {
    if (!['local', 'remote', 'keep-both'].includes(decision)) {
      return { ok: false, error: 'resolveConflict: decision must be local, remote or keep-both' }
    }
    const result = await engine.resolveConflict({ shareId, peerId, rel, decision })
    return result
  }

  // ------------------------------------------------------------- session sync
  // Relay keeps its own read-only archive of explicitly exported DSH sessions.
  // Bundles are validated and imported into the archive; DSH's own storage is
  // never written directly. Resuming/continuing an imported session happens
  // only through an explicit takeover, which seeds a brand new DSH session.

  const archiveRoot = path.join(root, 'session-archive')
  const sessionStaging = path.join(root, 'session-staging')
  fs.mkdirSync(archiveRoot, { recursive: true })
  recoverArchive(archiveRoot).catch((error) => logger.warn?.(`${name}: session archive recovery failed (${error?.message ?? error})`))

  function sessionError(error) {
    return { ok: false, error: String(error?.message ?? error), code: error?.code ?? null, ...(error?.missing ? { missing: error.missing } : {}) }
  }

  function liveSessionIds() {
    const agents = serviceOf(ctx, 'agents')
    try {
      return new Set((agents?.list?.() ?? []).map((agent) => agent.id))
    } catch {
      return new Set()
    }
  }

  function workspaceSessionIds(workspaceId) {
    const registry = serviceOf(ctx, 'workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') return []
    try {
      const workspace = registry.list().find((entry) => entry && String(entry.id) === String(workspaceId))
      return workspace && Array.isArray(workspace.sessionIds) ? [...workspace.sessionIds] : []
    } catch {
      return []
    }
  }

  sessionSync = createSessionSync({
    store, root, archiveRoot, deviceId: device.deviceId, logger, appVersion: VERSION,
    getPersistence: () => serviceOf(ctx, 'sessionPersistence'),
    getAttachments: () => serviceOf(ctx, 'attachments'),
    getWorkspaceIds: (workspaceId) => workspaceSessionIds(workspaceId),
    getWorkspaceDescriptor: (workspaceId) => rawWorkspaces().find((workspace) => workspace.id === workspaceId) ?? null,
    getLiveIds: () => [...liveSessionIds()],
    getPeerToken: (peerId) => readSecrets()[peerId]?.token ?? null,
  })

  async function listLocalSessions() {
    const persistence = serviceOf(ctx, 'sessionPersistence')
    if (!persistence || typeof persistence.list !== 'function') return []
    try {
      const snapshots = await persistence.list()
      const live = liveSessionIds()
      return snapshots
        .map((snapshot) => ({
          sessionId: snapshot.header?.id ?? null,
          parentSession: snapshot.header?.parentSession ?? null,
          createdAt: snapshot.header?.createdAt ?? null,
          cwd: snapshot.header?.cwd ?? null,
          origin: snapshot.header?.origin ?? null,
          agentPreset: snapshot.header?.agentPreset ?? null,
          eventCount: snapshot.eventCount ?? null,
          live: live.has(snapshot.header?.id),
        }))
        .filter((entry) => entry.sessionId)
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, 300)
    } catch (error) {
      logger.warn?.(`${name}: listing local sessions failed (${error?.message ?? error})`)
      return []
    }
  }

  async function sessionList() {
    let archived = []
    try {
      archived = await listArchived(archiveRoot)
    } catch (error) {
      return { ...sessionError(error), archived: [], local: [] }
    }
    return { ok: true, archived, local: await listLocalSessions(), archiveRoot }
  }

  async function sessionExport({ rootSessionId, includeAttachments = true } = {}) {
    const persistence = serviceOf(ctx, 'sessionPersistence')
    if (!persistence) return { ok: false, error: 'session persistence is not available on this device' }
    const rootId = typeof rootSessionId === 'string' ? rootSessionId.trim() : ''
    if (rootId === '') return { ok: false, error: 'sessionExport: rootSessionId is required' }
    fs.mkdirSync(sessionStaging, { recursive: true })
    const destDir = path.join(sessionStaging, `export-${rootId.replace(/[^A-Za-z0-9._-]/g, '_')}-${crypto.randomUUID()}`)
    try {
      const exported = await exportRootToBundle({
        persistence,
        attachments: serviceOf(ctx, 'attachments'),
        rootId,
        destDir,
        sourceDeviceId: device.deviceId,
        appVersion: VERSION,
        includeAttachments: includeAttachments !== false,
        liveIds: liveSessionIds(),
      })
      const bundle = await readBundle(destDir)
      const archive = await importBundle(archiveRoot, bundle, { deviceId: device.deviceId })
      return { ok: true, rootSessionId: rootId, manifest: exported.manifest, archive }
    } catch (error) {
      return sessionError(error)
    } finally {
      try {
        fs.rmSync(destDir, { recursive: true, force: true })
      } catch { /* staging cleanup is best effort */ }
    }
  }

  async function sessionImportFromPath({ dir } = {}) {
    const source = typeof dir === 'string' ? dir.trim() : ''
    if (source === '') return { ok: false, error: 'sessionImport: a bundle directory is required' }
    try {
      const bundle = await readBundle(source)
      const archive = await importBundle(archiveRoot, bundle, { deviceId: device.deviceId })
      return { ok: true, archive }
    } catch (error) {
      return sessionError(error)
    }
  }

  async function sessionTakeover({ rootSessionId, targetPath } = {}) {
    const sessionData = serviceOf(ctx, 'sessionData')
    if (!sessionData || typeof sessionData.create !== 'function') {
      return { ok: false, error: 'this DSH host does not expose sessionData; cannot fork a session' }
    }
    const rootId = typeof rootSessionId === 'string' ? rootSessionId.trim() : ''
    const targetCwd = typeof targetPath === 'string' ? targetPath.trim() : ''
    if (rootId === '' || targetCwd === '') return { ok: false, error: 'sessionTakeover: rootSessionId and targetPath are required' }
    try {
      if (!fs.statSync(targetCwd).isDirectory()) return { ok: false, error: 'targetPath is not a directory' }
    } catch {
      return { ok: false, error: 'targetPath does not exist' }
    }
    try {
      return await takeoverArchived(archiveRoot, rootId, { targetCwd: fs.realpathSync.native(targetCwd), sessionData })
    } catch (error) {
      return sessionError(error)
    }
  }

  async function sessionResolve({ rootSessionId, branchId, action } = {}) {
    try {
      return { ok: true, ...(await resolveDivergence(archiveRoot, String(rootSessionId ?? ''), { branchId, action })) }
    } catch (error) {
      return sessionError(error)
    }
  }

  function peerForSession(peerId) {
    const id = typeof peerId === 'string' ? peerId.trim() : ''
    const peer = store.readPeers().peers.find((entry) => entry.peerId === id)
    if (!peer) return { error: `no peer '${id}'` }
    if (peer.kind !== 'lan' || !peer.url) return { error: 'session transfer is only available for LAN peers' }
    const secret = readSecrets()[peer.peerId]?.token
    if (!secret) return { error: `peer '${id}' has no stored token` }
    return { peer, token: secret, base: String(peer.url).replace(/\/+$/, '') }
  }

  async function sessionPushToPeer({ peerId, rootSessionId } = {}) {
    const target = peerForSession(peerId)
    if (target.error) return { ok: false, error: target.error }
    const rootId = typeof rootSessionId === 'string' ? rootSessionId.trim() : ''
    if (rootId === '') return { ok: false, error: 'sessionPush: rootSessionId is required' }
    try {
      const bundle = await readArchived(archiveRoot, rootId)
      const attachments = []
      let total = 0
      for (const [attachmentId, entry] of bundle.attachmentsData ?? []) {
        const buffer = entry.buffer ?? await fs.promises.readFile(entry.path)
        total += buffer.length
        if (total > 32 * 1024 * 1024) return { ok: false, error: 'session bundle attachments exceed the 32 MiB transfer cap' }
        attachments.push({ attachmentId, data: buffer.toString('base64') })
      }
      const payload = {
        manifest: bundle.manifest,
        sessions: bundle.sessions.map((session) => ({ sessionId: session.sessionId, events: session.events })),
        attachments,
      }
      const response = await fetch(`${target.base}/relay/peer/session/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${target.token}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000),
      })
      if (!response.ok) return { ok: false, error: `peer refused the session bundle (HTTP ${response.status})` }
      return { ok: true, rootSessionId: rootId, peerId: target.peer.peerId, result: await response.json() }
    } catch (error) {
      return sessionError(error)
    }
  }

  async function sessionPullFromPeer({ peerId, rootSessionId } = {}) {
    const target = peerForSession(peerId)
    if (target.error) return { ok: false, error: target.error }
    const headers = { authorization: `Bearer ${target.token}` }
    const pullOne = async (rootId) => {
      const response = await fetch(`${target.base}/relay/peer/session/bundle?root=${encodeURIComponent(rootId)}`, { headers, signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`peer session fetch failed (HTTP ${response.status})`)
      const payload = await response.json()
      const attachmentsData = new Map()
      for (const entry of payload.attachments ?? []) attachmentsData.set(entry.attachmentId, { buffer: Buffer.from(entry.data, 'base64') })
      const remoteBundle = { manifest: payload.manifest, sessions: payload.sessions, attachmentsData }
      return importBundle(archiveRoot, remoteBundle, { deviceId: device.deviceId })
    }
    try {
      if (typeof rootSessionId === 'string' && rootSessionId.trim() !== '') {
        return { ok: true, results: [{ rootSessionId: rootSessionId.trim(), ...(await pullOne(rootSessionId.trim())) }] }
      }
      const listResponse = await fetch(`${target.base}/relay/peer/session/list`, { headers, signal: AbortSignal.timeout(15_000) })
      if (!listResponse.ok) return { ok: false, error: `peer session list failed (HTTP ${listResponse.status})` }
      const listed = await listResponse.json()
      const results = []
      for (const unit of listed.units ?? []) {
        results.push({ rootSessionId: unit.rootSessionId, ...(await pullOne(unit.rootSessionId)) })
      }
      return { ok: true, results }
    } catch (error) {
      return sessionError(error)
    }
  }

  // --------------------------------------------------------------------- api
  function mappingProfiles() {
    const md = normalizeMappingsDoc(store.readMappings())
    const groups = organize(loadGroupsDoc()).groups.map((group) => ({ id: group.id, title: group.title, parentId: group.parentId ?? null, color: group.color ?? null }))
    const workspaces = rawWorkspaces().map((workspace) => ({ id: workspace.id, path: workspace.path, title: workspace.title }))
    const shares = store.readShares().shares.map((share) => ({ shareId: share.shareId, title: share.title, rootPath: share.rootPath, workspaceId: share.workspaceId ?? null }))
    const peerIds = new Set([...Object.keys(md.peerOffers), ...Object.keys(md.profiles)])
    return {
      ok: true,
      pending: md.pending,
      peers: [...peerIds].map((peerId) => ({
        peerId,
        offer: md.peerOffers[peerId] ?? { groups: [], workspaces: [] },
        profile: md.profiles[peerId] ?? { groups: {}, shares: {} },
      })),
      local: { groups, workspaces, shares },
    }
  }

  function savePeerMapping(patch = {}) {
    if (!isPlainObject(patch) || typeof patch.peerId !== 'string' || patch.peerId === '') return { ok: false, error: 'savePeerMapping: peerId is required' }
    const peerExists = store.readPeers().peers.some((peer) => peer.peerId === patch.peerId)
    if (!peerExists) return { ok: false, error: `savePeerMapping: no peer '${patch.peerId}'` }
    let doc = normalizeMappingsDoc(store.readMappings())
    const groupPatch = patch.group && typeof patch.group === 'object' ? { ...patch.group } : null
    const sharePatch = patch.share && typeof patch.share === 'object' ? { ...patch.share } : null
    let groupsDoc = null
    if (groupPatch) {
      if (groupPatch.createTitle !== undefined) {
        const title = String(groupPatch.createTitle ?? '').trim()
        if (title === '') return { ok: false, error: 'savePeerMapping: new group title is required' }
        groupsDoc = groupsDoc || loadGroupsDoc()
        const created = addGroup(groupsDoc, { title }, { deviceId: device.deviceId, now: Date.now() })
        if (!created.ok) return created
        groupsDoc = created.doc
        groupPatch.localGroupId = created.groupId
      }
      if (groupPatch.localGroupId) {
        const candidate = groupsDoc || loadGroupsDoc()
        const found = candidate.groups && candidate.groups[groupPatch.localGroupId]
        if (!found || found.deleted) return { ok: false, error: `savePeerMapping: no local group '${groupPatch.localGroupId}'` }
      }
      if (groupPatch.aliasMode !== undefined && !['local', 'remote'].includes(groupPatch.aliasMode)) return { ok: false, error: 'savePeerMapping: aliasMode must be local or remote' }
      doc = setProfilePatch(doc, patch.peerId, {
        remoteGroupId: groupPatch.remoteGroupId, localGroupId: groupPatch.localGroupId,
        aliasMode: groupPatch.aliasMode, aliasLabel: groupPatch.aliasLabel,
      })
    }
    if (sharePatch) {
      const remoteShareId = typeof sharePatch.remoteShareId === 'string' ? sharePatch.remoteShareId.trim() : ''
      if (remoteShareId === '') return { ok: false, error: 'savePeerMapping: remoteShareId is required' }
      if (!isSafeId(remoteShareId)) return { ok: false, error: 'savePeerMapping: invalid remoteShareId' }
      const status = sharePatch.status === 'ignored' ? 'ignored' : sharePatch.status === 'linked' || sharePatch.localShareId || sharePatch.rootPath || sharePatch.localWorkspaceId || sharePatch.localGroupId ? 'linked' : 'pending'
      if (status === 'linked' && sharePatch.localGroupId && !resolveLocalGroupId(sharePatch.localGroupId)) return { ok: false, error: `savePeerMapping: no local group '${sharePatch.localGroupId}'` }
      let localShare = sharePatch.localShareId ? store.readShares().shares.find((entry) => entry.shareId === sharePatch.localShareId) : null
      if (sharePatch.localShareId && !localShare) return { ok: false, error: `savePeerMapping: no local share '${sharePatch.localShareId}'` }
      let localWorkspaceId = sharePatch.localWorkspaceId || localShare?.workspaceId || null
      if (localWorkspaceId && !rawWorkspaces().some((workspace) => workspace.id === localWorkspaceId)) return { ok: false, error: `savePeerMapping: no local workspace '${localWorkspaceId}'` }
      if (status === 'linked' && !localShare && localWorkspaceId) {
        localShare = store.readShares().shares.find((entry) => entry.workspaceId === localWorkspaceId) ?? null
      }
      let createdShareId = null
      if (status === 'linked' && !localShare) {
        let rootPath = typeof sharePatch.rootPath === 'string' ? sharePatch.rootPath.trim() : ''
        if (rootPath === '' && localWorkspaceId) rootPath = rawWorkspaces().find((workspace) => workspace.id === localWorkspaceId)?.path || ''
        if (rootPath === '') return { ok: false, error: 'savePeerMapping: choose a local workspace, existing share or rootPath' }
        const existingRoots = store.readShares().shares.filter((entry) => entry.shareId !== remoteShareId).map((entry) => entry.rootPath)
        const validation = validateShareRoot(rootPath, existingRoots)
        if (!validation.ok) return { ok: false, error: validation.error }
        const offer = doc.peerOffers?.[patch.peerId]?.workspaces?.find((entry) => entry.shareId === remoteShareId)
        const saved = saveShare({ shareId: remoteShareId, rootPath: validation.realPath, title: sharePatch.title || offer?.displayTitle || remoteShareId, workspaceId: localWorkspaceId })
        if (!saved.ok) return saved
        localShare = saved.share
        createdShareId = saved.share.shareId
      }
      if (status === 'linked' && localShare && !localWorkspaceId && localShare.workspaceId) localWorkspaceId = localShare.workspaceId
      if (status === 'linked' && sharePatch.localGroupId) {
        const result = assignToGroup({ kind: localWorkspaceId ? 'workspace' : 'share', key: localWorkspaceId || localShare.shareId, groupId: sharePatch.localGroupId })
        if (!result.ok) {
          if (createdShareId) store.writeShares({ ...store.readShares(), shares: store.readShares().shares.filter((entry) => entry.shareId !== createdShareId) })
          return result
        }
      }
      const offer = doc.peerOffers?.[patch.peerId]?.workspaces?.find((entry) => entry.shareId === remoteShareId)
      doc = setProfilePatch(doc, patch.peerId, {
        remoteShareId, status, localShareId: localShare?.shareId || null, localWorkspaceId: localWorkspaceId || null,
        localGroupId: sharePatch.localGroupId || null,
        relativeDir: sharePatch.relativeDir ?? offer?.relativeDir ?? undefined, leafName: sharePatch.leafName ?? offer?.leafName ?? undefined,
      })
      doc.pending = doc.pending.filter((entry) => !(entry.shareId === remoteShareId && (!entry.fromPeerId || entry.fromPeerId === patch.peerId)))
    }
    if (groupsDoc) persistGroupsDoc(groupsDoc)
    store.writeMappings(doc)
    return mappingProfiles()
  }

  function resolveLocalGroupId(id) {
    const group = loadGroupsDoc().groups?.[id]
    return group && !group.deleted ? group : null
  }

  const api = {
    async status() {
      const cfg = readConfig()
      const shares = store.readShares().shares
      const peers = store.readPeers().peers
      const engineStatus = engine.status()
      const accountInfo = await getAccountInfo(ctx)
      return {
        version: VERSION,
        device: { deviceId: device.deviceId, label: device.label },
        enabled: cfg.enabled,
        listening: serverState,
        discovering: discovery.running,
        discovered: discovery.list(),
        engine: engineStatus,
        conflicts: engineStatus.conflicts,
        recentConflicts: engineStatus.recentConflicts,
        counts: {
          shares: shares.length,
          sharesEnabled: shares.filter((share) => share.syncEnabled !== false).length,
          peers: peers.length,
          peersEnabled: peers.filter((peer) => peer.enabled !== false).length,
          queueDepth: engineStatus.queueDepth,
          conflicts: engineStatus.conflicts.length,
          mappingsPending: engineStatus.mappingsPending ?? 0,
        },
        transports: { kinds: Object.keys(TRANSPORTS), fields: TRANSPORT_FIELDS },
        account: accountInfo.signedIn ? 'signed-in' : (accountInfo.available ? 'signed-out' : 'unavailable'),
        accountInfo: publicAccount(accountInfo),
        sameAccountRequired: cfg.verifySameAccount,
        verification: verificationView(cfg, accountInfo),
        at: Date.now(),
      }
    },
    async workspaces() {
      const result = listWorkspaces()
      const partitions = loadGroupsDoc()
      const shares = store.readShares().shares
      const shareByWorkspace = new Map(shares.filter((share) => share.workspaceId).map((share) => [share.workspaceId, share.shareId]))
      const organized = organize(partitions)
      return {
        ...result,
        workspaces: result.workspaces.map((workspace) => ({
          ...workspace,
          group: groupForWorkspace(partitions, workspace.id, shares)?.id ?? null,
          shareId: shareByWorkspace.get(workspace.id) ?? null,
        })),
        groups: organized.groups,
      }
    },
    async partitions() {
      return partitionsPayload()
    },
    async tree() {
      return buildTree()
    },
    async shareDirs(options) {
      return shareDirs(options)
    },
    async setTreeRule(options) {
      return setTreeRule(options)
    },
    async migrateLegacyGrouping() {
      return migrateLegacyGrouping()
    },
    async accountInfo() {
      const info = await getAccountInfo(ctx, { force: true, withProfile: true })
      const cfg = readConfig()
      return {
        ok: true,
        ...publicAccount(info),
        sameAccountRequired: cfg.verifySameAccount,
        verification: verificationView(cfg, info),
        listenEnabled: cfg.listenEnabled,
        listening: serverState,
      }
    },
    async saveSettings(patch) {
      return saveSettings(patch)
    },
    async saveGroup(options) {
      return saveGroup(options)
    },
    async removeGroup(groupId) {
      return removeGroup(groupId)
    },
    async assignGroup(options) {
      return assignToGroup(options)
    },
    async moveGroup(options) {
      return moveGroupTo(options)
    },
    async addParentGroup(options) {
      return addParentGroupTo(options)
    },
    async saveSidebarPreferences(options) {
      return saveSidebarPreferences(options)
    },
    async archiveAllSessions(options) {
      return archiveAllSessions(options)
    },
    async groupShareCandidate(groupId) {
      return groupShareCandidate(groupId)
    },
    /** Strictly validated registration of a directory as a share. */
    async createShare({ rootPath, title, mode, groupId = null } = {}) {
      if (groupId !== null && groupId !== undefined) {
        const doc = loadGroupsDoc()
        const group = doc.groups?.[groupId]
        if (!group || group.deleted) return { ok: false, error: `createShare: no group '${groupId}'` }
      }
      const existing = store.readShares().shares
      const existingRoots = existing.map((share) => share.rootPath).filter(Boolean)
      const validation = validateShareRoot(rootPath, existingRoots)
      if (!validation.ok) return { ok: false, error: validation.error }
      const saved = saveShare({ rootPath: validation.realPath, title: title || path.basename(validation.realPath), mode })
      if (!saved.ok || groupId === null || groupId === undefined) return saved
      const doc = loadGroupsDoc()
      const bound = assignShare(doc, saved.share.shareId, groupId, { deviceId: device.deviceId, now: Date.now() })
      if (!bound.ok) {
        try { removeShare(saved.share.shareId) } catch { /* rollback is best effort */ }
        return { ok: false, error: bound.error }
      }
      if (bound.changed) persistGroupsDoc(bound.doc)
      return { ...saved, groupId }
    },
    async validateSharePath({ rootPath, existingRoots } = {}) {
      return validateShareRoot(rootPath, Array.isArray(existingRoots) ? existingRoots : [])
    },
    async savePartitions(patch) {
      return savePartitions(patch)
    },
    async shares() {
      return { shares: store.readShares().shares }
    },
    async saveShare(share) {
      return saveShare(share)
    },
    async removeShare(shareId) {
      return removeShare(shareId)
    },
    async peers() {
      const secrets = readSecrets()
      return {
        peers: store.readPeers().peers.map((peer) => ({
          ...peer,
          hasToken: peerHasSecret(peer.peerId),
          hasSecrets: secrets[peer.peerId] ? Object.keys(secrets[peer.peerId]).filter((key) => key !== 'at') : [],
        })),
      }
    },
    async savePeer(peer) {
      return savePeer(peer)
    },
    async removePeer(peerId) {
      return removePeer(peerId)
    },
    async pairingOpen() {
      return openPairing()
    },
    async pairingStatus() {
      return pairingStatus()
    },
    async pairingFingerprint(options) {
      return pairingFingerprint(options)
    },
    async pairingClaim(options) {
      return claimPairing(options)
    },
    async syncNow(options) {
      return syncNow(options)
    },
    async conflicts() {
      const status = engine.status()
      return { pending: status.conflicts, recent: status.recentConflicts }
    },
    async mappings() {
      return { pending: engine.pendingMappings() }
    },
    async mappingsProfiles() {
      return mappingProfiles()
    },
    async savePeerMapping(options) {
      return savePeerMapping(options)
    },
    /**
     * Place a peer's share at a local directory. This is the only way a share
     * learned from another device becomes real here: the path is the user's
     * choice, never a guess.
     */
    async mapShare({ shareId, rootPath, title, mode } = {}) {
      const id = typeof shareId === 'string' ? shareId.trim() : ''
      const target = typeof rootPath === 'string' ? rootPath.trim() : ''
      if (id === '' || target === '') return { ok: false, error: 'mapShare: shareId and rootPath are required' }
      if (!isSafeId(id)) return { ok: false, error: 'mapShare: invalid shareId' }
      const saved = saveShare({ shareId: id, rootPath: target, title, mode })
      if (!saved.ok) return saved
      const doc = normalizeMappingsDoc(store.readMappings())
      const pendingEntry = (doc.pending ?? []).find((entry) => entry.shareId === id)
      const next = (doc.pending ?? []).filter((entry) => entry.shareId !== id)
      let updated = { ...doc, pending: next }
      if (pendingEntry?.fromPeerId) {
        updated = setProfilePatch(updated, pendingEntry.fromPeerId, {
          remoteShareId: id, status: 'linked', localShareId: id, localWorkspaceId: saved.share.workspaceId || null,
          relativeDir: pendingEntry.relativeDir, leafName: pendingEntry.leafName,
        })
      }
      store.writeMappings(updated)
      return { ok: true, share: saved.share }
    },
    async dismissMapping(shareId) {
      const id = typeof shareId === 'string' ? shareId.trim() : ''
      if (id === '') return { ok: false, error: 'dismissMapping: shareId is required' }
      const doc = store.readMappings()
      const pendingEntry = (doc.pending ?? []).find((entry) => entry.shareId === id)
      const next = (doc.pending ?? []).filter((entry) => entry.shareId !== id)
      if (next.length === (doc.pending ?? []).length) return { ok: false, error: `dismissMapping: '${id}' is not pending` }
      let updated = normalizeMappingsDoc({ ...doc, pending: next })
      if (pendingEntry?.fromPeerId) updated = setProfilePatch(updated, pendingEntry.fromPeerId, { remoteShareId: id, status: 'ignored' })
      store.writeMappings(updated)
      return { ok: true, dismissed: id }
    },
    async resolveConflict(options) {
      return resolveConflict(options)
    },
    async inspectShare(shareId) {
      return engine.inspectShare(shareId)
    },
    async acceptBulkDelete(options) {
      return engine.acceptBulkDelete(options)
    },
    async dismissBulkDelete(options) {
      return engine.dismissBulkDelete(options)
    },
    async sessionList() {
      return sessionList()
    },
    async sessionExport(options) {
      return sessionExport(options)
    },
    async sessionImport(options) {
      return sessionImportFromPath(options)
    },
    async sessionTakeover(options) {
      return sessionTakeover(options)
    },
    async sessionResolve(options) {
      return sessionResolve(options)
    },
    async sessionPushToPeer(options) {
      return sessionPushToPeer(options)
    },
    async sessionPullFromPeer(options) {
      return sessionPullFromPeer(options)
    },
    async sessionSyncStatus() {
      return { ok: true, ...sessionSync.status() }
    },
  }

  Object.defineProperty(api, 'typertRemote', {
    value: Object.freeze({ service: api, serviceKey: NAMESPACE, namespace: NAMESPACE }),
  })

  const remoteParam = (parameter) => ({ name: parameter, wire: parameter, source: 'json', codec: { mode: 'src-json' } })
  const remoteInvocation = (method, parameters) => ({
    id: name + '#relay/' + method,
    service: NAMESPACE,
    namespace: NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters: parameters.map(remoteParam),
    result: { mode: 'src-json' },
  })
  const REMOTE_CONTRIBUTION = {
    package: name,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: [
      remoteInvocation('status', []),
      remoteInvocation('workspaces', []),
      remoteInvocation('partitions', []),
      remoteInvocation('tree', []),
      remoteInvocation('shareDirs', ['options']),
      remoteInvocation('setTreeRule', ['options']),
      remoteInvocation('migrateLegacyGrouping', []),
      remoteInvocation('accountInfo', []),
      remoteInvocation('saveSettings', ['patch']),
      remoteInvocation('saveGroup', ['options']),
      remoteInvocation('removeGroup', ['groupId']),
      remoteInvocation('assignGroup', ['options']),
      remoteInvocation('moveGroup', ['options']),
      remoteInvocation('addParentGroup', ['options']),
      remoteInvocation('saveSidebarPreferences', ['options']),
      remoteInvocation('archiveAllSessions', ['options']),
      remoteInvocation('groupShareCandidate', ['groupId']),
      remoteInvocation('createShare', ['options']),
      remoteInvocation('validateSharePath', ['options']),
      remoteInvocation('acceptBulkDelete', ['options']),
      remoteInvocation('dismissBulkDelete', ['options']),
      remoteInvocation('sessionList', []),
      remoteInvocation('sessionExport', ['options']),
      remoteInvocation('sessionImport', ['options']),
      remoteInvocation('sessionTakeover', ['options']),
      remoteInvocation('sessionResolve', ['options']),
      remoteInvocation('sessionPushToPeer', ['options']),
      remoteInvocation('sessionPullFromPeer', ['options']),
      remoteInvocation('sessionSyncStatus', []),
      remoteInvocation('savePartitions', ['patch']),
      remoteInvocation('shares', []),
      remoteInvocation('saveShare', ['share']),
      remoteInvocation('removeShare', ['shareId']),
      remoteInvocation('peers', []),
      remoteInvocation('savePeer', ['peer']),
      remoteInvocation('removePeer', ['peerId']),
      remoteInvocation('pairingOpen', []),
      remoteInvocation('pairingStatus', []),
      remoteInvocation('pairingFingerprint', ['options']),
      remoteInvocation('pairingClaim', ['options']),
      remoteInvocation('syncNow', ['options']),
      remoteInvocation('conflicts', []),
      remoteInvocation('resolveConflict', ['options']),
      remoteInvocation('mappings', []),
      remoteInvocation('mappingsProfiles', []),
      remoteInvocation('savePeerMapping', ['options']),
      remoteInvocation('mapShare', ['options']),
      remoteInvocation('dismissMapping', ['shareId']),
      remoteInvocation('inspectShare', ['shareId']),
    ],
  }

  // Run the one-time grouping hand-over at plugin load so the groups exist
  // before the page is opened (and stay after the old data file is removed).
  try {
    loadGroupsDoc()
  } catch (error) {
    logger.warn?.(`${name}: legacy grouping hand-over failed (${error?.message ?? error})`)
  }

  ctx.provide(NAMESPACE, api)
  ctx.inject(['typert'], (typert) => typert.typert.register(REMOTE_CONTRIBUTION))

  // ------------------------------------------------------------ model tool
  // Opt-in: the tool reads this machine's share list and conflict state, so it
  // stays out of every model's context until the user turns it on. Both switches
  // are volatile, so a flip takes effect without a restart.
  function volatileValue(field, fallback) {
    if (field === null || field === undefined) return fallback
    const value = typeof field.get === 'function' ? field.get() : field
    return value === undefined ? fallback : value
  }

  ctx.inject(['tools'], (scope) => {
    const tools = scope.tools
    if (!tools || typeof tools.register !== 'function') return

    const toolText = async (section) => {
      const status = await api.status()
      const language = volatileValue(config?.toolLanguage, 'auto')
      const zh = language === 'zh'
      const lines = []
      const push = (label, value) => lines.push(`${label}: ${value}`)

      if (section === 'status' || section === 'all') {
        push(zh ? '设备' : 'Device', `${status.device.deviceId} (${status.device.label})`)
        push(zh ? '监听' : 'Listening', status.listening.listening ? `${status.listening.host}:${status.listening.port}` : (status.listening.error ?? 'off'))
        push(zh ? '共享' : 'Shares', `${status.counts.shares} (${status.counts.sharesEnabled} ${zh ? '启用' : 'enabled'})`)
        push(zh ? '端点' : 'Peers', `${status.counts.peers} (${status.counts.peersEnabled} ${zh ? '启用' : 'enabled'})`)
        push(zh ? '队列' : 'Queue', status.counts.queueDepth)
        push(zh ? '待决冲突' : 'Pending conflicts', status.counts.conflicts)
        push(zh ? '账号' : 'Account', status.account)
      }
      if (section === 'shares' || section === 'all') {
        const shares = (await api.shares()).shares
        lines.push('')
        lines.push(zh ? '共享列表：' : 'Shares:')
        for (const share of shares.slice(0, 50)) {
          lines.push(`- ${share.shareId} ${share.title} [${share.mode}] ${share.syncEnabled === false ? 'paused' : 'active'} :: ${share.rootPath}`)
        }
      }
      if (section === 'peers' || section === 'all') {
        const peers = (await api.peers()).peers
        lines.push('')
        lines.push(zh ? '端点列表：' : 'Peers:')
        for (const peer of peers.slice(0, 50)) {
          lines.push(`- ${peer.peerId} ${peer.label} [${peer.kind}] ${peer.enabled === false ? 'disabled' : 'enabled'}`)
        }
      }
      if (section === 'conflicts') {
        const conflicts = await api.conflicts()
        lines.push(zh ? '待决冲突：' : 'Pending conflicts:')
        for (const conflict of conflicts.pending.slice(0, 50)) {
          lines.push(`- ${conflict.rel} (${conflict.shareId} / ${conflict.peerId}, policy ${conflict.policy})`)
        }
        if (conflicts.pending.length === 0) lines.push(zh ? '无。' : 'None.')
      }
      if (section === 'syncNow') {
        const result = await api.syncNow({})
        push(zh ? '同步完成' : 'Cycle finished', result.status.lastCycleMs + ' ms')
      }
      return lines.join('\n')
    }

    const registerTool = () => tools.register({
      name: 'workstation_relay',
      description: 'Read this machine\'s Kyoki workstation relay state: which workspace directories it syncs, which peers it syncs with, and which conflicts are waiting for a decision. Setting section to syncNow runs one synchronization pass and returns its summary. It reads local state only and never transfers file contents.',
      parameters: {
        type: 'object',
        properties: {
          section: {
            type: 'string',
            enum: ['status', 'shares', 'peers', 'conflicts', 'syncNow', 'all'],
            description: 'Which part to report. all returns status, shares and peers.',
            default: 'all',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render(_args, value) {
          return [{ type: 'text', text: String(value) }]
        },
      },
      async execute(args) {
        const requested = args && typeof args.section === 'string' ? args.section : 'all'
        const allowed = ['status', 'shares', 'peers', 'conflicts', 'syncNow', 'all']
        const section = allowed.includes(requested) ? requested : 'all'
        return await toolText(section)
      },
    })

    let registered = null
    const sync = () => {
      const want = volatileValue(config?.exposeTool, false) === true
      if (want && !registered) registered = registerTool()
      else if (!want && registered) {
        registered()
        registered = null
      }
    }
    sync()

    if (typeof ctx.on === 'function') {
      ctx.effect(() => {
        const off = ctx.on('loader/volatile-update', sync)
        return () => {
          if (typeof off === 'function') off()
          if (registered) {
            registered()
            registered = null
          }
        }
      }, `${name}: workstation_relay tool`)
    }
  })

  logger.info?.(`${name}: relay ready (storage: ${root})`)
}
