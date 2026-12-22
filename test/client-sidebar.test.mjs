import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const CLIENT = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const plain = (value) => JSON.parse(JSON.stringify(value))
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message)

function fakeReact() {
  class Component {
    constructor(props) { this.props = props || {}; this.state = {} }
    setState(patch) { this.state = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) } }
  }
  return {
    Component,
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
  }
}

function loadClient(extra = {}) {
  let boot = null
  const React = fakeReact()
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { boot = definition } } },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Promise, Date, Map, Set, JSON, Math, Number, String, Boolean, Array, Object, Error,
    ...extra,
  }
  vm.runInNewContext(CLIENT, sandbox, { filename: 'client.js' })
  assert.ok(boot && boot.id === '@local/kyoki-workstation-relay')
  const module = boot.factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected module: ${name}`)
  })
  return { module, React }
}

const GROUP_INPUT = {
  groups: [
    { id: 'g-learn', title: '学习', color: '#6e56cf', order: 0, collapsed: false, parentId: null },
    { id: 'g-sub', title: '子组', order: 0, collapsed: false, parentId: 'g-learn' },
    { id: 'g-empty', title: '空组', order: 1, collapsed: true, parentId: null },
  ],
  workspaceGroups: { w1: 'g-learn', w2: 'g-sub', 'w-gone': 'missing-group' },
  nativeWorkspaces: [
    { workspaceId: 'w1', path: 'E:\\Study\\A', title: 'Alpha', sessionIds: ['s1', 's2', 's-archived'] },
    { workspaceId: 'w2', path: 'E:\\Study\\B', title: '', sessionIds: ['s3'] },
    { workspaceId: 'w3', path: 'E:\\Loose', title: 'Loose', sessionIds: ['s4'] },
  ],
  sessionsState: {
    ids: ['s1', 's2', 's3', 's4', 's5', 's-blank', 's-subagent', 's-side'],
    byId: {
      s1: { id: 's1', title: '  实际标题  ', displayTitle: '实际标题', updatedAt: 10, running: true, retainedBy: {} },
      s2: { id: 's2', title: '', displayTitle: 'Alpha 目录名', updatedAt: 30, running: false, retainedBy: {} },
      's-archived': { id: 's-archived', title: '归档会话', updatedAt: 5, running: false, retainedBy: {} },
      s3: { id: 's3', title: '子组里的会话', updatedAt: 20, running: false, retainedBy: {} },
      s4: { id: 's4', displayTitle: 'basename-should-not-show', updatedAt: 15, running: false, retainedBy: {} },
      s5: { id: 's5', title: '散落会话', updatedAt: 40, running: false, retainedBy: {} },
      's-blank': { id: 's-blank', blank: true, updatedAt: 50, running: false, retainedBy: { mainView: 1 } },
      's-subagent': { id: 's-subagent', title: '子代理', origin: 'subagent', updatedAt: 60, running: true, retainedBy: {} },
      's-side': { id: 's-side', title: '旁支', origin: 'side', updatedAt: 60, running: true, retainedBy: {} },
    },
  },
  archivedSessionIds: ['s-archived'],
  pinnedSessionIds: ['s2'],
  showArchived: false,
  blankLabel: '新会话',
}

test('sidebar model nests workspaces and real sessions under plugin groups only', () => {
  const { module } = loadClient()
  const { buildWorkspaceSidebarModel } = module.__test
  const model = buildWorkspaceSidebarModel(GROUP_INPUT)

  same(model.groups.map((group) => group.id), ['g-learn', 'g-empty'])
  const learn = model.groups[0]
  assert.equal(learn.color, '#6e56cf')
  assert.equal(learn.children[0].type, 'workspace')
  assert.equal(learn.children[0].id, 'w1')
  assert.equal(learn.children[1].id, 'g-sub')
  same(learn.children[0].sessions.map((row) => row.id), ['s2', 's1'], 'pinned first, then recent update; archived hidden by default')
  assert.equal(model.groups[1].children.length, 0, 'empty groups remain visible')
  assert.equal(model.groups[1].collapsed, true)

  const [s2, s1] = learn.children[0].sessions
  assert.equal(s2.label, 's2', 'missing title falls back to the full session id, never displayTitle basename')
  assert.equal(s2.tooltip, 's2')
  assert.equal(s1.label, '实际标题')
  assert.equal(s1.tooltip, '实际标题', 'hover tooltip shows the full title, not the session id')
  assert.equal(s1.running, true)
  assert.equal(s1.label.includes('运行'), false, 'running state is not appended to the title')

  const sub = learn.children[1].children[0]
  assert.equal(sub.title, 'B', 'empty workspace title falls back to the path basename')
  assert.equal(sub.sessions[0].label, '子组里的会话')

  same(model.ungrouped.map((workspace) => workspace.id), ['w3'])
  assert.equal(model.ungrouped[0].sessions[0].label, 's4')
  same(model.unassigned.map((row) => row.label), ['新会话', '散落会话'], 'selected blank leads unpinned unassigned rows by recency')
  assert.equal(model.unassigned.some((row) => row.id === 's-subagent' || row.id === 's-side'), false, 'subagent and side sessions are hidden')
  assert.equal(JSON.stringify(model).includes('Alpha 目录名'), false, 'the native directory fallback is not used as a title')
})

test('sidebar model applies archived visibility, local filters and the share/workspace mapping', () => {
  const { module } = loadClient()
  const { buildWorkspaceSidebarModel, filterWorkspaceSidebarModel } = module.__test
  const archived = buildWorkspaceSidebarModel({ ...GROUP_INPUT, showArchived: true })
  const rows = archived.groups[0].children[0].sessions
  const hidden = rows.find((row) => row.id === 's-archived')
  assert.equal(hidden.label, '归档会话')
  assert.equal(hidden.archived, true)
  assert.equal(hidden.tooltip, '归档会话')

  const model = buildWorkspaceSidebarModel(GROUP_INPUT)
  const byTitle = filterWorkspaceSidebarModel(model, '实际')
  same(byTitle.groups[0].children.filter((child) => child.type === 'workspace').map((ws) => ws.id), ['w1'])
  same(byTitle.groups[0].children[0].sessions.map((row) => row.id), ['s1'])
  same(byTitle.groups[0].children.filter((child) => child.type === 'group'), [], 'non-matching subgroup removed while filtering')
  assert.equal(byTitle.unassigned.length, 0)

  const wholeGroup = filterWorkspaceSidebarModel(model, '学习')
  same(wholeGroup.groups[0].children[1].children[0].sessions.map((row) => row.id), ['s3'], 'matching a group keeps its full subtree')
  const byId = filterWorkspaceSidebarModel(model, 'S4')
  same(byId.ungrouped[0].sessions.map((row) => row.id), ['s4'], 'full session id is searchable case-insensitively')
  const none = filterWorkspaceSidebarModel(model, '没有这个会话')
  assert.equal(none.groups.length + none.ungrouped.length + none.unassigned.length, 0)
})

test('title helper and sync notices match the sidebar contract', () => {
  const { module } = loadClient()
  const { sessionTitleOf, syncOutcomeNotice, workspaceGroupTarget } = module.__test
  assert.equal(sessionTitleOf({ title: '  Real  ', displayTitle: 'Folder' }, 'session-x', '新会话'), 'Real')
  assert.equal(sessionTitleOf({ title: '   ', displayTitle: 'Folder' }, 'session-x', '新会话'), 'session-x')
  assert.equal(sessionTitleOf({ blank: true, displayTitle: 'Folder' }, 'session-y', '新会话'), '新会话')
  same(syncOutcomeNotice({ ran: true }, null), { tone: 'ok', text: 'sidebar.synced' })
  same(syncOutcomeNotice({ ran: false, reason: 'busy' }, null), { tone: 'info', text: 'sidebar.syncBusy' })
  same(syncOutcomeNotice({ ran: false, reason: 'disabled' }, { syncEnabled: false }), { tone: 'info', text: 'sidebar.syncPaused' })
  same(syncOutcomeNotice({ ran: false, reason: 'disabled' }, { syncEnabled: true }), { tone: 'info', text: 'sidebar.syncEngineOff' })
  same(workspaceGroupTarget('w1', { shareId: 'share-1' }), { kind: 'share', key: 'share-1' }, 'registered workspace groups through its synced share key')
  same(workspaceGroupTarget('w2', null), { kind: 'workspace', key: 'w2' }, 'unregistered workspace groups through its local workspace key')
})

test('workspace expansion defaults to collapsed except the current session workspace and explicit choices win', () => {
  const { module } = loadClient()
  const { isWorkspaceExpanded, currentSessionWorkspaceId } = module.__test
  const workspaces = [
    { workspaceId: 'w1', sessionIds: ['s1', 's2'] },
    { workspaceId: 'w2', sessionIds: ['s3'] },
  ]
  const sessions = { byId: { s3: { id: 's3', retainedBy: { mainView: 1 } } } }
  assert.equal(isWorkspaceExpanded({}, 'w1', false), false, 'unrecorded non-current workspaces start collapsed')
  assert.equal(isWorkspaceExpanded({}, 'w1', true), true, 'current workspace opens by fallback')
  assert.equal(isWorkspaceExpanded({ w1: true }, 'w1', false), true, 'explicit open wins')
  assert.equal(isWorkspaceExpanded({ w1: false }, 'w1', true), false, 'explicitly collapsed current workspace stays collapsed')
  assert.equal(currentSessionWorkspaceId(workspaces, sessions), 'w2')
  assert.equal(currentSessionWorkspaceId(workspaces, { byId: {} }), null)
})

test('logical group picker exposes four levels and excludes a subtree when moving a group', () => {
  const { module } = loadClient()
  const { flattenLogicalGroups } = module.__test
  const groups = [
    { id: 'a', title: '父', order: 0, parentId: null, color: '#111111' },
    { id: 'b', title: '子', order: 1, parentId: 'a', color: '#222222' },
    { id: 'c', title: '孙', order: 2, parentId: 'b' },
    { id: 'd', title: '曾孙', order: 3, parentId: 'c' },
    { id: 'e', title: '叔', order: 1, parentId: null },
  ]
  same(flattenLogicalGroups(groups).map((entry) => [entry.id, entry.depth]), [['a', 0], ['b', 1], ['c', 2], ['d', 3], ['e', 0]])
  const legalForB = flattenLogicalGroups(groups, { excludeSubtreeOf: 'b' })
  same(legalForB.map((entry) => entry.id), ['a', 'e'], 'moving B may not choose B, C or D as its parent')
  same(legalForB.map((entry) => entry.depth), [0, 0])
  same(flattenLogicalGroups(groups, { excludeSubtreeOf: 'a' }).map((entry) => entry.id), ['e'])
})

test('session menu descriptors restore quick actions and optional capabilities', () => {
  const { module } = loadClient()
  const { sessionMenuModel } = module.__test
  const active = sessionMenuModel({ archived: false, pinned: false, readAvailable: true, readReady: true, unread: false, forkAvailable: true, folderAvailable: true })
  same(active.map((item) => item.id), ['pin', 'rename', 'read', 'fork', 'copyId', 'openFolder', 'registerShare', 'archive'])
  assert.equal(active.find((item) => item.id === 'pin').labelKey, 'sessionMenu.pin')
  assert.equal(active.find((item) => item.id === 'read').disabled, false)
  const archived = sessionMenuModel({ archived: true, pinned: false, readAvailable: true, readReady: true, unread: true, forkAvailable: true, folderAvailable: false })
  same(archived.map((item) => item.id), ['rename', 'copyId', 'openFolder', 'registerShare', 'archive'], 'archived rows omit pin, read-state and fork')
  assert.equal(archived.find((item) => item.id === 'archive').labelKey, 'sessionMenu.unarchive')
  assert.equal(archived.find((item) => item.id === 'openFolder').disabled, true, 'folder action is disabled without native desktop capability')
  const pinned = sessionMenuModel({ archived: false, pinned: true, readAvailable: false, readReady: false, unread: false, forkAvailable: false, folderAvailable: false })
  assert.equal(pinned.find((item) => item.id === 'pin').labelKey, 'sessionMenu.unpin')
  assert.equal(pinned.some((item) => item.id === 'read'), false)
  assert.equal(pinned.find((item) => item.id === 'fork').disabled, true)
  assert.equal(active.find((item) => item.id === 'registerShare').disabled, true, 'share registration is disabled without a workspace')
  const shareable = sessionMenuModel({ archived: false, pinned: false, readAvailable: false, readReady: false, unread: false, forkAvailable: false, folderAvailable: true, shareAvailable: true })
  assert.equal(shareable.find((item) => item.id === 'registerShare').disabled, false)
  const shared = sessionMenuModel({ archived: false, pinned: false, readAvailable: false, readReady: false, unread: false, forkAvailable: false, folderAvailable: true, shareAvailable: true, alreadyShared: true })
  assert.equal(shared.find((item) => item.id === 'registerShare').disabled, true)
  assert.equal(shared.find((item) => item.id === 'registerShare').labelKey, 'sessionMenu.shared')
})

test('workspace path helpers cover drive, UNC, POSIX, canonical matching and nearest ancestor', () => {
  const { module } = loadClient()
  const { workspaceParentPath, normalizeWorkspacePath, nearestRegisteredWorkspaceAncestor } = module.__test
  assert.equal(workspaceParentPath('E:\\Work\\P\\Child'), 'E:\\Work\\P')
  assert.equal(workspaceParentPath('E:/Work/P/Child/'), 'E:\\Work\\P')
  assert.equal(workspaceParentPath('E:\\Work'), null, 'drive root has no parent to register')
  assert.equal(workspaceParentPath('\\\\server\\share\\a\\b'), '\\\\server\\share\\a')
  assert.equal(workspaceParentPath('\\\\server\\share\\a'), null, 'UNC share root is protected')
  assert.equal(workspaceParentPath('/home/user/project'), '/home/user')
  assert.equal(workspaceParentPath('/home'), null)
  assert.equal(workspaceParentPath('relative/path'), null)
  assert.equal(normalizeWorkspacePath('E:\\Work\\P\\'), 'E:/Work/P')
  const workspaces = [
    { workspaceId: 'p', path: 'E:\\Work\\P' },
    { workspaceId: 's', path: 'E:\\Work\\P\\Sub' },
    { workspaceId: 'other', path: 'E:\\Work\\P2' },
  ]
  assert.equal(nearestRegisteredWorkspaceAncestor('E:\\Work\\P\\Sub\\Leaf', workspaces), 's', 'longest directory-boundary ancestor wins')
  assert.equal(nearestRegisteredWorkspaceAncestor('E:\\Work\\P3\\Leaf', workspaces), null, 'prefix without directory boundary does not match')
  assert.equal(nearestRegisteredWorkspaceAncestor('e:\\work\\p\\sub\\leaf', workspaces), null, 'matching follows native case-sensitive comparison')
})

test('sidebar view model supports Kyoki hierarchy plus official workspace, tree and flat modes', () => {
  const { module } = loadClient()
  const { buildSidebarViewModel, normalizeSidebarView } = module.__test
  const nativeWorkspaces = [
    { workspaceId: 'wp', path: 'E:\\Work\\P', title: 'Parent', sessionIds: ['sp'] },
    { workspaceId: 'wc', path: 'E:\\Work\\P\\Child', title: 'Child', sessionIds: ['sc'] },
    { workspaceId: 'wx', path: 'E:\\Other', title: 'Other', sessionIds: [] },
    { workspaceId: 'wy', path: 'E:\\Other\\Y', title: 'Other Y', sessionIds: [] },
  ]
  const input = {
    groups: [{ id: 'g1', title: 'One', order: 0 }, { id: 'g2', title: 'Two', order: 1 }],
    workspaceGroups: { wp: 'g1', wc: 'g1', wx: 'g2', wy: 'g1' },
    nativeWorkspaces,
    sessionsState: {
      ids: ['sp', 'sc'],
      byId: {
        sp: { id: 'sp', title: 'Parent session', updatedAt: 1, retainedBy: {} },
        sc: { id: 'sc', title: 'Child session', updatedAt: 2, retainedBy: {} },
      },
    },
    archivedSessionIds: [], pinnedSessionIds: [], blankLabel: 'New session',
  }
  const kyoki = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true } })
  assert.equal(kyoki.mode, 'kyoki')
  const groupOne = kyoki.model.groups[0]
  const wp = groupOne.children.find((node) => node.type === 'workspace')
  assert.equal(wp.id, 'wp')
  assert.equal(wp.children[0].id, 'wc', 'same-group registered ancestor nests its child workspace')
  assert.equal(groupOne.children.some((node) => node.id === 'wy'), true, 'a workspace whose ancestor is in another logical group stays at its group root')
  assert.equal(groupOne.children.find((node) => node.id === 'wy').children.length, 0)

  const byWorkspace = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: false, groupBy: 'workspace' } })
  assert.equal(byWorkspace.mode, 'workspace')
  assert.equal(byWorkspace.model.groups.length, 0)
  assert.equal(byWorkspace.model.ungrouped.length, 4)
  assert.equal(byWorkspace.model.ungrouped.every((node) => node.children.length === 0), true, 'official workspace mode does not nest workspaces')

  const byTree = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: false, groupBy: 'workspace-tree' } })
  assert.equal(byTree.mode, 'workspace-tree')
  const treeParent = byTree.model.ungrouped.find((node) => node.id === 'wp')
  assert.equal(treeParent.children[0].id, 'wc', 'official workspace-tree nests across logical groups')

  const flat = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: false, groupBy: 'flat', orderBy: 'updated' } })
  assert.equal(flat.mode, 'flat')
  same(flat.model.allSessions.map((row) => row.id), ['sc', 'sp'], 'flat mode lists visible sessions globally')
  same(normalizeSidebarView({ groupBy: 'bad', kyokiEnabled: 'no' }), { kyokiEnabled: true, groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'default' })
})

test('sidebar view ordering and archived filter are applied before manual or flat rendering', () => {
  const { module } = loadClient()
  const { buildSidebarViewModel } = module.__test
  const input = {
    groups: [{ id: 'g', title: 'G', order: 0 }], workspaceGroups: { w: 'g' },
    nativeWorkspaces: [{ workspaceId: 'w', path: 'E:\\W', title: 'W', sessionIds: ['s1', 's2', 's3'] }],
    sessionsState: { ids: ['s1', 's2', 's3'], byId: {
      s1: { id: 's1', title: 'One', updatedAt: 30, retainedBy: {} },
      s2: { id: 's2', title: 'Two', updatedAt: 10, retainedBy: {} },
      s3: { id: 's3', title: 'Three', updatedAt: 20, retainedBy: {} },
    } },
    archivedSessionIds: ['s2'], pinnedSessionIds: ['s3'], blankLabel: 'New',
  }
  const updated = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true, orderBy: 'updated', archivedFilter: 'default' } })
  same(updated.model.allSessions.map((row) => row.id), ['s3', 's1'], 'pinned first, then recent; archived hidden')
  const manual = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true, orderBy: 'manual', archivedFilter: 'show' } })
  same(manual.model.allSessions.map((row) => row.id), ['s3', 's1', 's2'], 'pinned first then native sessionIds order; archived shown')
  const only = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true, orderBy: 'manual', archivedFilter: 'only' } })
  same(only.model.allSessions.map((row) => row.id), ['s2'], 'only archived sessions remain')
})

test('drag drop resolver handles workspace grouping, group nesting, sibling order and invalid cycles', () => {
  const { module } = loadClient()
  const { resolveDragDrop } = module.__test
  const groups = [
    { id: 'a', title: 'A', parentId: null, order: 0, deleted: false },
    { id: 'b', title: 'B', parentId: null, order: 1, deleted: false },
    { id: 'c', title: 'C', parentId: 'a', order: 0, deleted: false },
    { id: 'd', title: 'D', parentId: 'c', order: 0, deleted: false },
  ]
  const ctx = { groups, workspaceGroups: { w1: 'a', w2: 'b', w3: null }, workspaceIds: new Set(['w1', 'w2', 'w3']) }
  same(resolveDragDrop({ kind: 'workspace', id: 'w1' }, { kind: 'group', id: 'b', ratio: 0.5 }, ctx), { type: 'assign', workspaceId: 'w1', groupId: 'b' })
  assert.equal(resolveDragDrop({ kind: 'workspace', id: 'w1' }, { kind: 'group', id: 'a', ratio: 0.5 }, ctx), null, 'dropping into the current group is a no-op')
  same(resolveDragDrop({ kind: 'workspace', id: 'w1' }, { kind: 'workspace', id: 'w2', ratio: 0.5 }, ctx), { type: 'assign', workspaceId: 'w1', groupId: 'b' }, 'drop onto a workspace uses its logical group')
  same(resolveDragDrop({ kind: 'workspace', id: 'w1' }, { kind: 'root' }, ctx), { type: 'assign', workspaceId: 'w1', groupId: null })
  assert.equal(resolveDragDrop({ kind: 'workspace', id: 'w3' }, { kind: 'root' }, ctx), null, 'already ungrouped needs no move')
  same(resolveDragDrop({ kind: 'group', id: 'b' }, { kind: 'group', id: 'a', ratio: 0.5 }, ctx), { type: 'moveGroup', groupId: 'b', parentId: 'a', beforeId: null })
  assert.equal(resolveDragDrop({ kind: 'group', id: 'a' }, { kind: 'group', id: 'c', ratio: 0.5 }, ctx), null, 'cannot drop a group into its own descendant')
  assert.equal(resolveDragDrop({ kind: 'group', id: 'a' }, { kind: 'group', id: 'a', ratio: 0.5 }, ctx), null)
  same(resolveDragDrop({ kind: 'group', id: 'b' }, { kind: 'group', id: 'c', ratio: 0.1 }, ctx), { type: 'moveGroup', groupId: 'b', parentId: 'a', beforeId: 'c' })
  same(resolveDragDrop({ kind: 'group', id: 'b' }, { kind: 'group', id: 'c', ratio: 0.9 }, ctx), { type: 'moveGroup', groupId: 'b', parentId: 'a', beforeId: null })
  same(resolveDragDrop({ kind: 'group', id: 'c' }, { kind: 'group', id: 'b', ratio: 0.5 }, ctx), { type: 'moveGroup', groupId: 'c', parentId: 'b', beforeId: null })
  same(resolveDragDrop({ kind: 'group', id: 'c' }, { kind: 'root' }, ctx), { type: 'moveGroup', groupId: 'c', parentId: null, beforeId: null })
  assert.equal(resolveDragDrop({ kind: 'group', id: 'a' }, { kind: 'root' }, ctx), null, 'already at top level is a no-op')
})

test('recency tiers spread age across 10 bands with the far band as pale ice for old or missing activity', () => {
  const { module } = loadClient()
  const { recencyTier } = module.__test
  const now = Date.UTC(2026, 11, 22, 12, 0, 0)
  assert.equal(recencyTier(now - 10 * 60 * 1000, now), 0)
  assert.equal(recencyTier(now - 20 * 60 * 1000, now), 0)
  assert.equal(recencyTier(now - 3 * 60 * 60 * 1000, now), 0)
  assert.equal(recencyTier(now - 3 * 24 * 60 * 60 * 1000, now), 4)
  assert.equal(recencyTier(now - 30 * 24 * 60 * 60 * 1000, now), 9)
  assert.equal(recencyTier(0, now), 9)
  assert.equal(recencyTier(now + 60_000, now), 0, 'future timestamps clamp to most recent')
})

test('rankRecencyTiers spreads visible rows across 10 tiers with deterministic ordering and no empty inputs', () => {
  const { module } = loadClient()
  const { rankRecencyTiers } = module.__test
  const entries = [
    { key: 'a', latest: 100 },
    { key: 'b', latest: 200 },
    { key: 'c', latest: 50 },
    { key: 'd', latest: 0 },
    { key: 'e', latest: 150 },
  ]
  const ranks = rankRecencyTiers(entries, { tiers: 10 })
  assert.equal(ranks.get('b'), 0, 'latest row takes tier 0')
  assert.equal(ranks.get('e'), 2)
  assert.equal(ranks.get('a'), 5)
  assert.equal(ranks.get('c'), 7)
  assert.equal(ranks.get('d'), 9, 'missing activity takes the farthest tier')
  assert.equal(rankRecencyTiers([], { tiers: 10 }).size, 0)
  assert.equal(rankRecencyTiers([{ key: 'only', latest: 10 }], { tiers: 10 }).get('only'), 0)
  assert.equal(rankRecencyTiers([{ key: 'x', latest: 10 }, { key: 'y', latest: 20 }], { tiers: 10 }).get('x'), 9)
})

test('age-based recencyTier uses 10 bands with the far band as pale ice for missing activity', () => {
  const { module } = loadClient()
  const { recencyTier } = module.__test
  const now = Date.UTC(2026, 11, 22, 12, 0, 0)
  assert.equal(recencyTier(now - 10 * 60 * 1000, now, { tiers: 10 }), 0)
  assert.equal(recencyTier(now - 3 * 24 * 60 * 60 * 1000, now, { tiers: 10 }), 4)
  assert.equal(recencyTier(now - 30 * 24 * 60 * 60 * 1000, now, { tiers: 10 }), 9)
  assert.equal(recencyTier(0, now, { tiers: 10 }), 9)
})

test('shared relay tree store discards stale responses and keeps the last good snapshot on failure', async () => {
  const { module } = loadClient()
  const { createRelayTreeStore } = module.__test
  const pending = []
  const store = createRelayTreeStore(() => new Promise((resolve) => pending.push(resolve)))
  const seen = []
  const off = store.subscribe((snapshot) => seen.push(snapshot))
  const first = store.refresh()
  const second = store.refresh()
  pending[1]({ ok: true, marker: 'newer' })
  await second
  assert.equal(store.getSnapshot().tree.marker, 'newer')
  pending[0]({ ok: true, marker: 'older' })
  await first
  assert.equal(store.getSnapshot().tree.marker, 'newer', 'late older response is ignored')
  assert.ok(seen.some((snapshot) => snapshot.tree && snapshot.tree.marker === 'newer'))

  const third = store.refresh()
  pending[2]({ ok: false, error: 'network down' })
  await third
  assert.equal(store.getSnapshot().tree.marker, 'newer', 'a failed refresh preserves the last successful tree')
  assert.match(store.getSnapshot().error, /network down/)
  store.clearError()
  assert.equal(store.getSnapshot().error, null)
  off()
})

function fakeClientContext({ failSidebarRegistration = false } = {}) {
  const registrations = []
  const injections = []
  const sidebarRegistration = () => registrations.find((entry) => entry.options.name === 'sidebar.workspaces' && !entry.disposed)
  const slots = {
    register(options, component) {
      if (failSidebarRegistration && options.name === 'sidebar.workspaces') throw new Error('priority collision')
      const record = { options, component, disposed: false }
      registrations.push(record)
      return () => { record.disposed = true }
    },
    inject(name, callback) {
      const record = { name, callback, active: true, handle: null, releaseCount: 0 }
      injections.push(record)
      try {
        record.handle = callback()
      } catch {
        record.handle = null
      }
      const controller = () => {
        if (!record.active) return
        record.active = false
        record.releaseCount += 1
        if (typeof record.handle === 'function') record.handle()
        record.handle = null
      }
      return controller
    },
  }
  const emptySource = (value) => ({ getSnapshot: () => value, subscribe: () => () => {} })
  const ctx = {
    connection: { rpc: { call: () => Promise.resolve({ ok: true, value: { ok: true } }) } },
    slots,
    remote: { desktopFiles: { open: async ({ path }) => ({ ok: true, value: { opened: true, path } }), canOpen: async () => ({ ok: true, value: true }) } },
    sessions: { list: emptySource({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }) },
    workspaces: { list: emptySource({ items: [], archivedSessionIds: [], pinnedSessionIds: [], phase: 'ready', state: 'idle' }) },
    uiWorkspace: { openSession() {}, startSession() {}, rename: async () => {}, delete: async () => {}, create: async () => ({}) },
    get(key) {
      if (key === 'sessions') return ctx.sessions
      if (key === 'workspaces') return ctx.workspaces
      if (key === 'uiWorkspace') return ctx.uiWorkspace
      if (key === 'remote.desktopFiles') return ctx.remote.desktopFiles
      return undefined
    },
  }
  return { ctx, registrations, injections, sidebarRegistration }
}

test('apply claims sidebar.workspaces below native priority and releases it when switching modes', () => {
  const { module } = loadClient()
  const harness = fakeClientContext()
  module.apply(harness.ctx)
  same([...module.inject].sort(), ['connection', 'locale', 'remote', 'remote.desktopFiles', 'sessions', 'slots', 'uiWorkspace', 'workspaces'].sort())
  const sidebar = harness.sidebarRegistration()
  assert.ok(sidebar, 'plugin occupant is registered')
  assert.equal(sidebar.options.priority, -10)
  assert.equal(sidebar.options.id, 'kyoki-workspace-sidebar')
  assert.equal(typeof sidebar.component, 'function')
  assert.equal(harness.injections.filter((entry) => entry.name === 'sidebar.workspaces').length, 1)
  assert.ok(harness.registrations.find((entry) => entry.options.name === 'sidebar.panellist'), 'relay panel icon stays')
  assert.ok(harness.registrations.find((entry) => entry.options.name === 'main'), 'relay management panel stays')

  const main = harness.registrations.find((entry) => entry.options.name === 'main')
  const boundaryElement = main.component()
  assert.equal(typeof boundaryElement.type, 'function', 'management panel is protected by its own error boundary')
  const panelElement = boundaryElement.children[0]
  const pref = panelElement.props.sidebarPref
  assert.equal(pref.get(), true)
  pref.set(false)
  assert.equal(harness.sidebarRegistration(), undefined, 'native occupant becomes visible after release')
  assert.equal(pref.get(), false)
  pref.set(true)
  const remounted = harness.sidebarRegistration()
  assert.ok(remounted && remounted !== sidebar)
  assert.equal(remounted.options.priority, -10)
  assert.equal(pref.get(), true)
})

test('a sidebar render failure reports back and removes only this plugin occupant', async () => {
  const { module } = loadClient()
  const harness = fakeClientContext()
  module.apply(harness.ctx)
  const sidebar = harness.sidebarRegistration()
  const boundary = sidebar.component({ wide: true })
  assert.equal(typeof boundary.props.onError, 'function')
  boundary.props.onError(new Error('render exploded'))
  await Promise.resolve()
  assert.equal(harness.sidebarRegistration(), undefined, 'failed occupant is disposed so the next occupant renders')
  assert.ok(harness.registrations.find((entry) => entry.options.name === 'main' && !entry.disposed), 'the management panel is still usable to re-enable it')

  const broken = loadClient()
  const failed = fakeClientContext({ failSidebarRegistration: true })
  assert.doesNotThrow(() => broken.module.apply(failed.ctx))
  assert.equal(failed.sidebarRegistration(), undefined, 'a priority conflict leaves the native occupant in place')
})
