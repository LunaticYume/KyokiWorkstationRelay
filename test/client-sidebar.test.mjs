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
      s2: { id: 's2', title: '', updatedAt: 30, running: false, retainedBy: {} },
      's-archived': { id: 's-archived', title: '归档会话', updatedAt: 5, running: false, retainedBy: {} },
      s3: { id: 's3', title: '子组里的会话', updatedAt: 20, running: false, retainedBy: {} },
      s4: { id: 's4', updatedAt: 15, running: false, retainedBy: {} },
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
  assert.equal(s2.label, 's2', 'missing title falls back to the short session id')
  assert.equal(s2.tooltip, 's2 · s2', 'tooltip keeps the full session id recoverable')
  assert.equal(s1.label, '实际标题')
  assert.equal(s1.tooltip, '实际标题 · s1', 'hover tooltip appends the full session id')
  assert.equal(s1.running, true)
  assert.equal(s1.label.includes('运行'), false, 'running state is not appended to the title')

  const sub = learn.children[1].children[0]
  assert.equal(sub.title, 'B', 'empty workspace title falls back to the path basename')
  assert.equal(sub.sessions[0].label, '子组里的会话')

  same(model.ungrouped.map((workspace) => workspace.id), ['w3'])
  assert.equal(model.ungrouped[0].sessions[0].label, 's4')
  same(model.unassigned.map((row) => row.label), ['新会话', '散落会话'], 'selected blank leads unpinned unassigned rows by recency')
  assert.equal(model.unassigned.some((row) => row.id === 's-subagent' || row.id === 's-side'), false, 'subagent and side sessions are hidden')
  assert.equal(model.ungrouped[0].sessions[0].tooltip, 's4 · s4', 'short-id label keeps the full id in the tooltip')
})

test('sidebar model applies archived visibility, local filters and the share/workspace mapping', () => {
  const { module } = loadClient()
  const { buildWorkspaceSidebarModel, filterWorkspaceSidebarModel } = module.__test
  const archived = buildWorkspaceSidebarModel({ ...GROUP_INPUT, showArchived: true })
  const rows = archived.groups[0].children[0].sessions
  const hidden = rows.find((row) => row.id === 's-archived')
  assert.equal(hidden.label, '归档会话')
  assert.equal(hidden.archived, true)
  assert.equal(hidden.tooltip, '归档会话 · s-archived')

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
  const { sessionTitleOf, sessionTooltipOf, shortIdOf, isWorkspaceArchiveActiveError, syncOutcomeNotice, workspaceGroupTarget } = module.__test
  assert.equal(sessionTitleOf({ title: '  Real  ', displayTitle: 'Folder' }, 'session-x', '新会话'), 'Real')
  assert.equal(sessionTitleOf({ title: '   ', displayTitle: 'Folder' }, 'session-x', '新会话'), 'x', 'no title falls back to the short id; displayTitle is ignored')
  assert.equal(sessionTitleOf({ blank: true, title: '重命名后的空会话', displayTitle: 'Folder' }, 'session-y', '新会话'), '重命名后的空会话', 'a renamed blank session shows its title')
  assert.equal(sessionTitleOf({ blank: true, displayTitle: 'Folder' }, 'session-y', '新会话'), '新会话', 'an unnamed blank session keeps the blank label; displayTitle is ignored')
  assert.equal(sessionTitleOf({ blank: true }, 'session-y', '新会话'), '新会话', 'an unnamed blank session keeps the blank label')
  assert.equal(sessionTitleOf({ blank: true, title: '', displayTitle: 'session-y' }, 'session-y', '新会话'), '新会话', 'displayTitle equal to the session id does not shadow the blank label')
  assert.equal(sessionTitleOf({ title: '', displayTitle: 'session-z' }, 'session-z', '新会话'), 'z', 'a titleless non-blank session shows the short id')
  assert.equal(sessionTitleOf({}, 'session-7e7709df-6e95-46d6-808b-8bb15801564e', '新会话'), '7e7709df', 'a real session id renders as its first UUID segment')
  assert.equal(shortIdOf('session-7e7709df-6e95-46d6-808b-8bb15801564e'), '7e7709df')
  assert.equal(shortIdOf('s4'), 's4', 'an id without the session- prefix keeps its head segment')
  assert.equal(shortIdOf(''), '', 'an empty id stays empty')
  assert.equal(sessionTooltipOf({ title: '', displayTitle: 'Folder' }, 'session-x', '新会话'), 'x · session-x', 'tooltip always carries the full session id')
  assert.equal(sessionTooltipOf({ blank: true }, 'session-y', '新会话'), '新会话 · session-y')
  assert.equal(sessionTooltipOf({ blank: true, title: '重命名后的空会话' }, 'session-y', '新会话'), '重命名后的空会话 · session-y')
  assert.equal(isWorkspaceArchiveActiveError({ name: 'WorkspaceArchiveError' }), true)
  assert.equal(isWorkspaceArchiveActiveError({ name: 'WorkspaceActiveSessionsError' }), true)
  assert.equal(isWorkspaceArchiveActiveError({ code: 'workspace/sessions-active' }), true)
  assert.equal(isWorkspaceArchiveActiveError(new Error('network down')), false)
  assert.equal(isWorkspaceArchiveActiveError(null), false)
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

test('opening a session no longer pins the workspace open and unrecorded old workspaces fold again', () => {
  const adapter = (from, to) => CLIENT.slice(CLIENT.indexOf(from), CLIENT.indexOf(to))
  const openSession = adapter('const openSession = (row) => {', 'const startSession = (workspaceId) => {')
  assert.ok(openSession.includes('revealGroupChain'), 'opening a session still reveals the logical group chain')
  assert.ok(!openSession.includes('persistWorkspaceReveal'), 'opening a session must not write an explicit workspace expansion override')

  const { module } = loadClient()
  const { isWorkspaceExpanded } = module.__test
  assert.equal(isWorkspaceExpanded({}, 'w-old', false), false, 'an old unrecorded workspace falls back to collapsed after the current session moves away')
})

test('one-time local cleanup drops legacy workspaceExpanded true pins and never revives them', () => {
  const PREFS_KEY = 'kwr.sidebar.localPrefs.v1'
  const store = new Map([[PREFS_KEY, JSON.stringify({ workspaceExpanded: { wa: true, wb: false, wc: 'junk' }, groupExpanded: { g1: true } })]])
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
  }
  const { module } = loadClient({ localStorage })
  const { clearWorkspaceExpandedTrue, isWorkspaceExpanded } = module.__test

  const cleaned = clearWorkspaceExpandedTrue({ workspaceExpanded: { wa: true, wb: false, wc: 'junk' } })
  same(cleaned.workspaceExpanded, { wb: false }, 'true pins removed, explicit false kept, junk dropped')
  assert.equal(cleaned.changed, true)
  same(clearWorkspaceExpandedTrue({ workspaceExpanded: { wb: false } }), { workspaceExpanded: { wb: false }, changed: false }, 'a clean map reports no change')

  const persisted = JSON.parse(store.get(PREFS_KEY))
  same(persisted.workspaceExpanded, { wb: false }, 'module load cleared the stored true pins')
  same(persisted.groupExpanded, { g1: true }, 'group expansion is untouched')
  assert.ok(store.has(`${PREFS_KEY}.trueCleared.v1`), 'the one-time marker was written')

  const workspacePreferences = { ...{}, ...persisted.workspaceExpanded }
  assert.equal(isWorkspaceExpanded(workspacePreferences, 'wa', false), false, 'a cleared workspace stays closed by fallback and never revives')
  assert.equal(isWorkspaceExpanded(workspacePreferences, 'wb', true), false, 'explicit false still beats holdsCurrent')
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
  same(normalizeSidebarView({ groupBy: 'bad', kyokiEnabled: 'no' }), {
    kyokiEnabled: true, groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'default', overflowThreshold: 5,
  })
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

test('updated sidebar order follows updatedAt descending while manual keeps native order', () => {
  const { module } = loadClient()
  const { buildSidebarViewModel } = module.__test
  const input = {
    groups: [],
    workspaceGroups: {},
    nativeWorkspaces: [{ workspaceId: 'w', path: 'E:\\W', title: 'W', sessionIds: ['s-native-first', 's-opened', 's-message', 's-iso', 's-bad'] }],
    sessionsState: { ids: ['s-native-first', 's-opened', 's-message', 's-iso', 's-bad'], byId: {
      's-native-first': { id: 's-native-first', title: 'Native first', updatedAt: 100, retainedBy: {} },
      's-opened': { id: 's-opened', title: 'Opened', updatedAt: 10, retainedBy: {} },
      's-message': { id: 's-message', title: 'Message', updatedAt: 300, retainedBy: {} },
      's-iso': { id: 's-iso', title: 'ISO timestamp', updatedAt: '1970-01-01T00:00:00.600Z', retainedBy: {} },
      's-bad': { id: 's-bad', title: 'Bad timestamp', updatedAt: 'not-a-timestamp', retainedBy: {} },
    } },
    archivedSessionIds: [], pinnedSessionIds: [], blankLabel: 'New',
  }
  const updated = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true, orderBy: 'updated' } })
  same(
    updated.model.allSessions.map((row) => row.id),
    ['s-iso', 's-message', 's-native-first', 's-opened', 's-bad'],
    'updatedAt descending wins; ISO parses and bad values sort as zero',
  )
  assert.equal(updated.model.allSessions.find((row) => row.id === 's-iso').updatedAt, 600)
  assert.equal(updated.model.allSessions.find((row) => row.id === 's-bad').updatedAt, 0)

  const manual = buildSidebarViewModel({ ...input, sidebarView: { kyokiEnabled: true, orderBy: 'manual' } })
  same(
    manual.model.allSessions.map((row) => row.id),
    ['s-native-first', 's-opened', 's-message', 's-iso', 's-bad'],
    'manual mode keeps the native sessionIds order',
  )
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

test('recencyTier spreads ages across all 16 bands with exact boundaries and monotonic clamping', () => {
  const { module } = loadClient()
  const { recencyTier } = module.__test
  const now = Date.UTC(2026, 11, 22, 12, 0, 0)
  const week = 7 * 24 * 60 * 60 * 1000
  const step = week / 16

  for (let tier = 0; tier < 16; tier += 1) {
    assert.equal(recencyTier(now - tier * step, now, { tiers: 16 }), tier, `tier ${tier} starts at its boundary`)
    assert.equal(recencyTier(now - ((tier + 1) * step - 1), now, { tiers: 16 }), tier, `tier ${tier} holds until the next boundary`)
  }

  let previous = -1
  for (let halfSteps = 0; halfSteps <= 34; halfSteps += 1) {
    const tier = recencyTier(now - (halfSteps * step) / 2, now, { tiers: 16 })
    assert.ok(tier >= previous, 'older timestamps never move to a more recent band')
    assert.ok(tier >= 0 && tier <= 15, '16-band tiers stay in range')
    previous = tier
  }
  assert.equal(previous, 15, 'ages beyond seven days clamp to the farthest band')
  assert.equal(recencyTier(now + 60_000, now, { tiers: 16 }), 0, 'future timestamps clamp to the most recent band')
  assert.equal(recencyTier(0, now, { tiers: 16 }), 15, 'missing activity takes the farthest band')
  assert.equal(recencyTier(now - 10 * 60 * 1000, now), 0, 'the existing 10-band default is unchanged')
})

test('rankRecencyTiers spans all 16 tiers with deterministic ordering and missing-activity handling', () => {
  const { module } = loadClient()
  const { rankRecencyTiers } = module.__test
  const entries = Array.from({ length: 16 }, (_, index) => ({ key: `row-${index}`, latest: 1600 - index * 100 }))
  const ranks = rankRecencyTiers(entries, { tiers: 16 })
  assert.equal(ranks.size, 16)
  for (let index = 0; index < 16; index += 1) {
    assert.equal(ranks.get(`row-${index}`), index, `row ${index} lands in its 16-band rank`)
  }

  const withMissing = rankRecencyTiers([
    { key: 'fresh', latest: 200 },
    { key: 'missing', latest: 0 },
    { key: 'mid', latest: 100 },
  ], { tiers: 16 })
  assert.equal(withMissing.get('fresh'), 0)
  assert.equal(withMissing.get('mid'), 8)
  assert.equal(withMissing.get('missing'), 15, 'missing activity stays in tier 15 regardless of visible row count')
  assert.equal(rankRecencyTiers([{ key: 'only', latest: 10 }], { tiers: 16 }).get('only'), 0)
  assert.equal(rankRecencyTiers([{ key: 'only-missing', latest: 0 }], { tiers: 16 }).get('only-missing'), 15)
  assert.equal(rankRecencyTiers([], { tiers: 16 }).size, 0)

  const tied = rankRecencyTiers([{ key: 'b', latest: 50 }, { key: 'a', latest: 50 }], { tiers: 16 })
  assert.equal(tied.get('a'), 0, 'equal timestamps fall back to key order')
  assert.equal(tied.get('b'), 15)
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
      if (key === 'remote:desktopFiles') return ctx.remote.desktopFiles
      return undefined
    },
  }
  return { ctx, registrations, injections, sidebarRegistration }
}

test('apply claims sidebar.workspaces below native priority and releases it when switching modes', () => {
  const { module } = loadClient()
  const harness = fakeClientContext()
  module.apply(harness.ctx)
  same([...module.inject].sort(), ['connection', 'locale', 'remote', 'remote:desktopFiles', 'sessions', 'slots', 'uiWorkspace', 'workspaces'].sort())
  assert.ok(CLIENT.includes("service('remote:desktopFiles')"), 'desktop files is resolved by its colon service key')
  assert.ok(CLIENT.includes("service('uiSession:sessionStatus')"), 'session status is resolved by its colon service key')
  assert.doesNotMatch(CLIENT, /service\('(?:remote|uiSession)\./, 'no dotted associated service key remains')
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

test('popup placement measures menu height, flips above the trigger, clamps horizontally and caps tall menus', () => {
  const { module } = loadClient()
  const { placePopupMenu } = module.__test

  const below = placePopupMenu({ anchor: { left: 100, right: 132, top: 100, bottom: 132 }, width: 224, height: 180, vw: 800, vh: 600 })
  same(below, { left: 100, top: 136, width: 224, maxHeight: 456, placement: 'below' })

  const middle = { left: 100, right: 132, top: 300, bottom: 332 }
  const boundary = placePopupMenu({ anchor: middle, width: 224, height: 256, vw: 800, vh: 600 })
  same(boundary, { left: 100, top: 336, width: 224, maxHeight: 256, placement: 'below' }, 'exact fit below stays below')
  const flip = placePopupMenu({ anchor: middle, width: 224, height: 257, vw: 800, vh: 600 })
  same(flip, { left: 100, top: 39, width: 224, maxHeight: 288, placement: 'above' })

  const bottom = { left: 100, right: 132, top: 540, bottom: 572 }
  const above = placePopupMenu({ anchor: bottom, width: 224, height: 180, vw: 800, vh: 600 })
  same(above, { left: 100, top: 356, width: 224, maxHeight: 528, placement: 'above' })

  const tall = placePopupMenu({ anchor: bottom, width: 224, height: 600, vw: 800, vh: 600 })
  same(tall, { left: 100, top: 8, width: 224, maxHeight: 528, placement: 'above' }, 'oversized menu clamps to viewport and scrolls internally')

  const lower = placePopupMenu({ anchor: { left: 100, right: 132, top: 150, bottom: 182 }, width: 224, height: 500, vw: 800, vh: 600 })
  same(lower, { left: 100, top: 186, width: 224, maxHeight: 406, placement: 'below' }, 'stays below when below has more room')

  const rightEdge = placePopupMenu({ anchor: { left: 750, right: 782, top: 100, bottom: 132 }, width: 224, height: 100, vw: 800, vh: 600 })
  assert.equal(rightEdge.left, 568)
  const leftEdge = placePopupMenu({ anchor: { left: -10, right: 22, top: 100, bottom: 132 }, width: 224, height: 100, vw: 800, vh: 600 })
  assert.equal(leftEdge.left, 8)
  const narrow = placePopupMenu({ anchor: { left: 100, right: 130, top: 280, bottom: 290 }, width: 324, height: 300, vw: 200, vh: 300 })
  same(narrow, { left: 8, top: 8, width: 184, maxHeight: 268, placement: 'above' })
  const legacyAnchor = placePopupMenu({ anchor: { left: 20, right: 52, bottom: 132 }, width: 224, height: 100, vw: 800, vh: 600 })
  assert.equal(legacyAnchor.top, 136, 'anchors without top still place below')
})

test('popup anchors carry live trigger tops while dead side-preview code is gone', () => {
  assert.equal((CLIENT.match(/anchor: \{ left: rect\.left, right: rect\.right, top: rect\.top, bottom: rect\.bottom \}/g) || []).length, 5)
  assert.equal((CLIENT.match(/trigger: triggerRefs\.current\.get\(menu\.triggerKey\)/g) || []).length, 6)
  assert.match(CLIENT, /data-kwr-popup-placement/)
  assert.doesNotMatch(CLIENT, /previewTimerRef|previewGroups|scheduleGroupPreview|kwr-[^`\n]*-pane\{/)
  assert.doesNotMatch(CLIENT, /'group\.(previewTitle|previewHint|previewCount|createChildAndAssign)'/)
})

test('archive-all gives active-session failures a directed notice and keeps the generic fallback', () => {
  assert.match(CLIENT, /const archived = await remote\('archiveAllSessions', \{ options: \{ workspaceId: workspace\.workspaceId \} \}\)/)
  assert.match(CLIENT, /if \(!archived \|\| archived\.ok !== true\) \{/)
  assert.match(CLIENT, /if \(archived && archived\.code\) error\.code = archived\.code/)
  assert.match(CLIENT, /if \(archived && archived\.name\) error\.name = archived\.name/)
  assert.match(CLIENT, /const canArchiveAll = typeof remote === 'function' && typeof rpcCall === 'function'/)
  assert.match(CLIENT, /if \(typeof remote !== 'function' \|\| typeof rpcCall !== 'function'\) \{/)
  assert.doesNotMatch(CLIENT, /uiWorkspaceService\.archiveAllSessions/, 'the removed host uiWorkspace method is no longer referenced')
  assert.match(CLIENT, /const runAction = useCallback\(async \(key, action, successText, errorTextFor\) => \{/)
  assert.match(CLIENT, /const directed = typeof errorTextFor === 'function' \? errorTextFor\(error\) : null/)
  assert.match(CLIENT, /setNotice\(\{ tone: 'error', text: directed \|\| describeError\(error\) \}\)/)
  assert.match(CLIENT, /\(error\) => isWorkspaceArchiveActiveError\(error\) \? t\('sidebar\.archiveAllActive'\) : null\)/)
  assert.ok(CLIENT.includes("'sidebar.archiveAllActive': '有活跃会话未归档，请先结束或暂停正在运行的会话'"))
  assert.ok(CLIENT.includes("'sidebar.archiveAllActive': 'Active sessions were not archived; stop or pause running sessions first'"))
})

test('workspace menu keeps native-equivalent actions, right-click binding and the toolbar native fallback', () => {
  assert.match(CLIENT, /key: 'reveal-workspace'[^\n]*t\('sidebar\.revealWorkspace'\)/)
  assert.match(CLIENT, /key: 'archive-all-sessions'[^\n]*t\('sidebar\.archiveAllSessions'\)/)
  assert.match(CLIENT, /const openWorkspaceFolder = [\s\S]*?desktopFilesService\.open\(\{ path \}\)/)
  assert.match(CLIENT, /const archived = await remote\('archiveAllSessions', \{ options: \{ workspaceId: workspace\.workspaceId \} \}\)/)
  assert.match(CLIENT, /onContextMenu: \(event\) => openWorkspaceMenu\(node\.id, event\)/)
  assert.match(CLIENT, /key: 'native-sidebar'[^\n]*t\('sidebar\.useNative'\)/)
  assert.match(CLIENT, /const renderMoreMenu = \(\) => [\s\S]*?t\('sidebar\.useNative'\)/)
  assert.doesNotMatch(CLIENT, /contextMenus/)
})

test('grip leads workspace and group rows while session rows keep only the overflow button', () => {
  const slice = (from, to) => CLIENT.slice(CLIENT.indexOf(from), CLIENT.indexOf(to))
  const sessionBlock = slice('const renderSession = (row, depth) => {', 'const dropAttribute = (kind, id) => {')
  const workspaceBlock = slice('const renderWorkspace = (node, depth) => {', 'const renderGroup = (group, depth) => {')
  const groupBlock = slice('const renderGroup = (group, depth) => {', 'const renderBucket = (key, title, count, children, depth) => {')

  for (const [name, block] of [['workspace', workspaceBlock], ['group', groupBlock]]) {
    const gripAt = block.indexOf("key: 'grip'")
    const mainAt = block.indexOf("key: 'main'")
    assert.ok(gripAt !== -1 && mainAt !== -1, `${name} row keeps both grip and main`)
    assert.ok(gripAt < mainAt, `${name} row renders the grip before the main button`)
    assert.equal((block.match(/key: 'grip'/g) || []).length, 1, `${name} row has exactly one grip`)
  }

  assert.ok(sessionBlock.includes("key: 'more'"), 'session row keeps the overflow menu button')
  assert.ok(!sessionBlock.includes("key: 'archive'"), 'session row no longer renders a quick archive button')
  assert.ok(!sessionBlock.includes("key: 'pin'"), 'session row no longer renders a quick pin button')
  assert.doesNotMatch(CLIENT, /pinBusy|archiveBusy/, 'dead busy flags of the removed quick buttons are gone')
  assert.match(CLIENT, /-row>\.kwr-[^`\n]+-grip\{width:18px\}/, 'row-leading grip is narrowed')
  assert.match(CLIENT, /-grip\{touch-action:none;cursor:grab;position:relative;z-index:1\}/, 'grip is a positioned hit-area context layered above adjacent row buttons')
  assert.match(CLIENT, /-row>\.kwr-[^`\n]+-grip::before\{content:"";position:absolute;inset:0 -3px\}/, 'grip hit area extends 3px on both sides without changing its 18px visual width')

  assert.ok(workspaceBlock.includes("t('drag.gripWorkspace', { name: node.title })"), 'workspace grip uses the action label')
  assert.ok(groupBlock.includes("t('drag.gripGroup', { name: group.title })"), 'group grip uses the action label')
  assert.equal((workspaceBlock.match(/drag\.gripWorkspace/g) || []).length, 2, 'workspace grip title and aria-label both use the action label')
  assert.equal((groupBlock.match(/drag\.gripGroup/g) || []).length, 2, 'group grip title and aria-label both use the action label')
  assert.doesNotMatch(workspaceBlock.slice(workspaceBlock.indexOf("key: 'grip'"), workspaceBlock.indexOf("key: 'main'")), /drag\.pickup/)
  assert.doesNotMatch(groupBlock.slice(groupBlock.indexOf("key: 'grip'"), groupBlock.indexOf("key: 'main'")), /drag\.pickup/)
  for (const line of [
    "'drag.gripWorkspace': '按住拖动以移动工作区 {name}'",
    "'drag.gripGroup': '按住拖动以移动分组 {name}'",
    "'drag.gripWorkspace': 'Drag to move workspace {name}'",
    "'drag.gripGroup': 'Drag to move group {name}'",
    "'drag.pickupWorkspace': '正在拖动工作区 {name}'",
    "'drag.pickupGroup': '正在拖动分组 {name}'",
    "'drag.pickupWorkspace': 'Dragging workspace {name}'",
    "'drag.pickupGroup': 'Dragging group {name}'",
  ]) assert.ok(CLIENT.includes(line), `locale keeps ${line}`)
  assert.ok(CLIENT.includes("t(drag.kind === 'workspace' ? 'drag.pickupWorkspace' : 'drag.pickupGroup'"), 'drag status line keeps the pickup labels')
})

test('depth-zero group rows get a left hit-area compensation without marking other rows', () => {
  const slice = (from, to) => CLIENT.slice(CLIENT.indexOf(from), CLIENT.indexOf(to))
  const workspaceBlock = slice('const renderWorkspace = (node, depth) => {', 'const renderGroup = (group, depth) => {')
  const groupBlock = slice('const renderGroup = (group, depth) => {', 'const renderBucket = (key, title, count, children, depth) => {')
  assert.match(groupBlock, /'data-depth-zero': depth === 0 \? 'true' : undefined/, 'only depth-zero group rows carry the hit-area marker')
  assert.doesNotMatch(workspaceBlock, /data-depth-zero/, 'workspace rows never carry the depth-zero marker')
  assert.match(
    CLIENT,
    /-group-row\[data-depth-zero="true"\]\{padding-left:calc\(var\(--kwr-depth,0\) \* 7px \+ 4px\)\}/,
    'the marker adds 3px only to depth-zero group row padding for grip hit area',
  )
  assert.match(CLIENT, /-row\{display:flex[^}\n]*padding-left:calc\(var\(--kwr-depth,0\) \* 7px \+ 1px\)/, 'the base row rule is not widened globally')
})

test('running rows surge left to right and the breathing halo code is gone', () => {
  assert.match(CLIENT, /@keyframes kwr-halo-surge\{0%\{background-position:200% 0\}100%\{background-position:-100% 0\}\}/)
  assert.match(CLIENT, /data-activity="running"\]::after\{background:linear-gradient\(90deg/)
  assert.match(CLIENT, /@keyframes kwr-halo-sweep\{0%\{background-position:200% 0\}100%\{background-position:-100% 0\}\}/)
  assert.match(CLIENT, /data-activity="completed"\]::after\{[^`\n]*animation:kwr-halo-sweep \.6s ease-in-out 5 forwards\}/, 'completed sweep keeps its transparent end frame instead of snapping back to the half-visible start position')
  assert.match(CLIENT, /prefers-reduced-motion:reduce\)\{\.kwr-[^`\n]+-row\[data-activity\]::after\{animation:none;background:none\}/)
  const reduceLine = CLIENT.split('\n').find((line) => line.includes('prefers-reduced-motion:reduce') && line.includes('data-activity'))
  assert.ok(reduceLine, 'the reduce-motion activity rule exists')
  const reducedRunning = reduceLine.match(/data-activity="running"\]::after\{([^}]*)\}/)[1]
  assert.equal(reducedRunning.includes('0 0 0 3px'), false, 'reduced running row keeps no outline ring')
  assert.equal(reducedRunning.includes('32px'), false, 'reduced running row keeps no halo glow')
  const reducedCompleted = reduceLine.match(/data-activity="completed"\]::after\{([^}]*)\}/)[1]
  assert.equal(reducedCompleted.includes('0 0 0 3px'), false, 'reduced completed row keeps no outline ring')
  assert.equal(reducedCompleted.includes('36px'), false, 'reduced completed row keeps no halo glow')
  assert.doesNotMatch(CLIENT, /kwr-row-breathe|kwr-row-complete|kwr-halo-breathe|kwr-halo-complete/)
})

test('goalProgressOf reads the goal projection defensively and clamps the ratio', () => {
  const { module } = loadClient()
  const { goalProgressOf } = module.__test
  const goal = (roundsStarted, maxGoalRounds) => ({ projectionValues: { goal: { goal: { phase: 'running', maxGoalRounds }, roundsStarted, updatedAt: 1 } } })

  assert.equal(goalProgressOf(goal(3, 12)), 0.25, 'roundsStarted / maxGoalRounds drives the ratio')
  assert.equal(goalProgressOf(goal(30, 12)), 1, 'overrunning rounds clamp to 1')
  assert.equal(goalProgressOf(goal(-2, 12)), 0, 'negative rounds clamp to 0')
  assert.equal(goalProgressOf(goal(0, 0)), null, 'maxGoalRounds=0 disables the bar')
  assert.equal(goalProgressOf({}), null, 'missing projectionValues disables the bar')
  assert.equal(goalProgressOf(null), null)
  assert.equal(goalProgressOf({ projectionValues: { goal: { roundsStarted: 2 } } }), null, 'a goal projection without limits disables the bar')
  assert.equal(goalProgressOf(goal(null, 12)), null, 'a null roundsStarted is unknown progress, not zero')
  assert.equal(goalProgressOf(goal('', 12)), null, 'an empty roundsStarted is unknown progress, not zero')

  assert.match(CLIENT, /-progress\{position:absolute;left:3px;right:3px;bottom:1px;height:2px/)
  assert.match(CLIENT, /sessionActivity\.activity === 'running' && goalProgress != null/)
})

test('right-click workspace menu anchors at the pointer without the overflow trigger override', () => {
  assert.match(CLIENT, /if \(event\.type === 'contextmenu'\) \{/)
  assert.match(CLIENT, /kind: 'workspace', wsId: workspaceId, mode: 'main', triggerKey: null, anchor \{?\}?/)
})

test('sidebar hierarchy wires distinct row shapes and typography for group, workspace, session and bucket rows', () => {
  assert.match(CLIENT, /className: 'kwr-[^']+-row kwr-[^']+-group-row'/)
  assert.match(CLIENT, /className: 'kwr-[^']+-row kwr-[^']+-workspace-row'/)
  assert.match(CLIENT, /className: 'kwr-[^']+-row kwr-[^']+-session-row'/)
  assert.match(CLIENT, /className: 'kwr-[^']+-row kwr-[^']+-bucket-row'/)
  assert.match(CLIENT, /-group-row [^\n]*-group-title\{font-weight:600\}/)
  assert.match(CLIENT, /-workspace-row [^\n]*-workspace-title\{font-weight:400\}/)
  assert.match(CLIENT, /-session-row\{[^\n]*font-weight:300/)
  assert.match(CLIENT, /key: 'branch'[^\n]*h\(SvgIcon, \{ name: 'branch', size: 12 \}\)/)
  assert.match(CLIENT, /-bucket-mark\{[^\n]*height:2px/)
  assert.doesNotMatch(CLIENT, /-session\{display:flex/)
})

test('workspace overflow is render-only: the model keeps all sessions and search reaches the folded tail', () => {
  const { module } = loadClient()
  const { buildSidebarViewModel, filterWorkspaceSidebarModel } = module.__test
  const ids = Array.from({ length: 13 }, (_, index) => `s${String(index).padStart(2, '0')}`)
  const byId = Object.fromEntries(ids.map((id, index) => [id, {
    id, title: index === 0 ? 'Oldest hidden target' : `Session ${index}`, updatedAt: index + 1, running: index === 2, retainedBy: {},
  }]))
  const built = buildSidebarViewModel({
    groups: [{ id: 'g', title: 'Group', order: 0 }],
    workspaceGroups: { 'w-big': 'g' },
    nativeWorkspaces: [{ workspaceId: 'w-big', path: 'E:\\Big', title: 'Big', sessionIds: ids }],
    sessionsState: { ids, byId },
    archivedSessionIds: [], pinnedSessionIds: [], sidebarView: { kyokiEnabled: true, orderBy: 'updated' },
  })
  const big = built.model.groups[0].children.find((node) => node.id === 'w-big')
  assert.equal(big.sessions.length, 13, 'the model node is never truncated to K')
  same(big.sessions.map((row) => row.id), [...ids].reverse(), 'the model keeps the full updatedAt-descending order')
  assert.equal(built.model.allSessions.length, 13, 'flat/all data remains complete')
  assert.equal(big.sessions.find((row) => row.id === 's02').running, true, 'a running session can live past K')
  const tail = big.sessions[12]
  assert.equal(tail.id, 's00', 'the oldest target sits beyond the first ten')
  const filtered = filterWorkspaceSidebarModel(built.model, 'oldest hidden target')
  assert.equal(filtered.groups[0].children[0].sessions[0].id, 's00', 'search reaches the would-be folded tail without truncation')
  assert.equal(built.model.filtering, false, 'the unfiltered model stays complete')
})

test('workspace children split at the sidebarView threshold (default K=5) and append one overflow bucket row only for the tail', () => {
  const slice = (from, to) => CLIENT.slice(CLIENT.indexOf(from), CLIENT.indexOf(to))
  const workspaceBlock = slice('const renderWorkspace = (node, depth) => {', 'const renderGroup = (group, depth) => {')
  const bucketBlock = slice('const renderBucket = (key, title, count, children, depth) => {', 'const renderSessionMenu = () => {')
  assert.match(CLIENT, /const SESSION_OVERFLOW_THRESHOLD = 5\b/, 'the default K is five')
  assert.match(workspaceBlock, /const visible = node\.sessions\.slice\(0, sidebarView\.overflowThreshold\)/, 'only the first K sessions render directly, using the effective sidebarView value')
  assert.match(workspaceBlock, /const rest = node\.sessions\.slice\(sidebarView\.overflowThreshold\)/, 'the tail is sliced with the same sidebarView value')
  assert.ok(workspaceBlock.includes('...visible.map((row) => renderSession(row, depth + 1))'), 'visible rows keep the original depth')
  assert.ok(workspaceBlock.includes("renderBucket('bucket:overflow:' + node.id, t('sidebar.moreSessions', { count: rest.length }), rest.length,"), 'the overflow container uses the shared bucket renderer')
  assert.ok(workspaceBlock.includes('rest.length > 0 ? [renderBucket('), 'the bucket is appended only when a tail exists')
  assert.ok(workspaceBlock.includes('rest.map((row) => renderSession(row, depth + 2))'), 'the tail sessions render as bucket children')
  assert.ok(!CLIENT.slice(CLIENT.indexOf('function buildWorkspaceSidebarModel'), CLIENT.indexOf('const renderWorkspace')).includes('SESSION_OVERFLOW_THRESHOLD'), 'the model layer never uses the render threshold')
  assert.ok(bucketBlock.includes("const isOverflow = key.startsWith('bucket:overflow:')"), 'bucket rendering knows the overflow key prefix')
  assert.ok(bucketBlock.includes('isOverflow ? toggleOverflow(key) : toggleCollapsed(key)'), 'overflow rows toggle their own expanded set while legacy buckets keep collapsed-set semantics')
  assert.ok(CLIENT.includes("'sidebar.moreSessions': '还有 {count} 个更早会话'"))
  assert.ok(CLIENT.includes("'sidebar.moreSessions': '{count} earlier sessions'"))
  assert.ok(CLIENT.includes("for (const row of filtered.allSessions || []) rows.push(renderSession(row, 0))"), 'flat mode remains the untouched full-list escape hatch')
})

test('overflowThreshold normalization defaults to 5, clamps 3-50 and falls back for non-numbers', () => {
  const { module } = loadClient()
  const { normalizeSidebarView } = module.__test
  assert.equal(normalizeSidebarView({}).overflowThreshold, 5)
  assert.equal(normalizeSidebarView({ overflowThreshold: 1 }).overflowThreshold, 3, 'below range clamps to 3')
  assert.equal(normalizeSidebarView({ overflowThreshold: 51 }).overflowThreshold, 50, 'above range clamps to 50')
  assert.equal(normalizeSidebarView({ overflowThreshold: '7' }).overflowThreshold, 5, 'non-number strings fall back to 5')
  assert.equal(normalizeSidebarView({ overflowThreshold: NaN }).overflowThreshold, 5)
  assert.equal(normalizeSidebarView({ overflowThreshold: 7.6 }).overflowThreshold, 8)
  assert.equal(normalizeSidebarView({ overflowThreshold: 12 }).overflowThreshold, 12)
})

test('RelayPanel overview exposes a numeric overflowThreshold control with clamping and rollback', () => {
  const controlStart = CLIENT.indexOf('function OverflowThresholdControl(')
  const controlEnd = CLIENT.indexOf('function Alert(', controlStart)
  const control = CLIENT.slice(controlStart, controlEnd)
  assert.ok(controlStart > 0 && controlEnd > controlStart)
  assert.ok(control.includes("type: 'number'"), 'the control is a number input')
  assert.ok(control.includes('min: OVERFLOW_THRESHOLD_MIN') && control.includes('max: OVERFLOW_THRESHOLD_MAX') && control.includes('step: 1'))
  assert.ok(control.includes("t('detail.overflowThreshold')") && control.includes("t('detail.overflowThresholdRange')"))
  assert.ok(control.includes('parseOverflowThresholdInput'), 'typed values are normalized before saving')
  assert.ok(control.includes("'aria-label': `${t('detail.overflowThreshold')} − 1`"))
  assert.ok(control.includes("'aria-label': `${t('detail.overflowThreshold')} + 1`"))
  assert.ok(control.includes('const ok = await onCommit(next)'))
  assert.ok(control.includes('setDraft(String(ok ? next : current))'), 'a failed commit restores the prior displayed value')

  const panelStart = CLIENT.indexOf('function RelayPanel(')
  const panelEnd = CLIENT.indexOf('function SessionArchive(', panelStart)
  const panel = CLIENT.slice(panelStart, panelEnd)
  assert.ok(panel.includes('const updateSidebarView = async (patch) => {'))
  assert.ok(panel.includes("const value = await remote('saveSidebarPreferences', { options: { sidebarView: patch } })"))
  assert.ok(panel.includes('setLocalPrefs({ sidebarView: previous })'), 'a failed host save rolls the local override back')
  assert.ok(panel.includes('setActionError(describeError(error))'), 'a failed host save shows a notice')
  assert.ok(panel.includes('value: sidebarView.overflowThreshold'), 'the control reads the merged host + local value')
  assert.ok(panel.includes('onCommit: (next) => updateSidebarView({ overflowThreshold: next })'), 'the control saves through the sidebarView pipeline')
  assert.ok(panel.includes("h('h3', null, t('tree.overview'))"))
  const zhCopy = CLIENT.slice(CLIENT.indexOf('const ZH = {'), CLIENT.indexOf('const EN = {'))
  const enCopy = CLIENT.slice(CLIENT.indexOf('const EN = {'), CLIENT.indexOf('// ------------------------------------------------------------------ rpc'))
  assert.ok(zhCopy.includes("'detail.overflowThreshold': '每工作区直出会话数'"))
  assert.ok(enCopy.includes("'detail.overflowThreshold': 'Sessions shown per workspace'"))
  assert.ok(zhCopy.includes("'detail.overflowThresholdRange': '3–50'") && enCopy.includes("'detail.overflowThresholdRange': '3–50'"))
})

test('overflow expansion state persists separately and keeps existing collapsed bucket keys compatible', () => {
  const collapsedKey = CLIENT.match(/const COLLAPSED_KEY = '([^']+)'/)[1]
  const overflowKey = CLIENT.match(/const OVERFLOW_EXPANDED_KEY = '([^']+)'/)[1]
  const store = new Map([
    [collapsedKey, JSON.stringify(['bucket:unassigned', 'bucket:ungrouped', 'not-a-bucket'])],
    [overflowKey, JSON.stringify(['bucket:overflow:w-big', 7, 'other:key', 'bucket:overflow:w-other'])],
  ])
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
  }
  const { module } = loadClient({ localStorage })
  const { readCollapsedSet, readOverflowExpandedSet } = module.__test
  same([...readCollapsedSet()], ['bucket:unassigned', 'bucket:ungrouped'], 'legacy bucket collapse keys remain readable and foreign keys stay filtered')
  same([...readOverflowExpandedSet()], ['bucket:overflow:w-big', 'bucket:overflow:w-other'], 'only overflow bucket keys load from the expanded store')
  assert.ok(CLIENT.includes('const [overflowExpanded, setOverflowExpanded] = useState(readOverflowExpandedSet)'), 'expanded set is initialized empty/from storage')
  assert.ok(CLIENT.includes('localStorage.setItem(OVERFLOW_EXPANDED_KEY, JSON.stringify([...overflowExpanded]))'), 'expanded set persists as a JSON array under its own key')
  assert.ok(CLIENT.includes('}, [overflowExpanded])'), 'the persistence effect follows expanded set changes')
  assert.match(CLIENT, /if \(typeof key === 'string' && key\.startsWith\('bucket:overflow:'\)\) return searching \|\| overflowExpanded\.has\(key\)/, 'searching short-circuits overflow buckets open')
  const empty = loadClient({ localStorage: { getItem: () => null, setItem() {} } }).module.__test
  same([...empty.readOverflowExpandedSet()], [], 'absence means folded by default')
  same([...empty.readCollapsedSet()], ['bucket:unassigned'], 'legacy default remains collapsed unassigned bucket')
})

test('container rows use a 16-tier amber ramp while session rows keep the blue ramp', () => {
  const baseTiers = [...CLIENT.matchAll(/^\.kwr-[^\n]+?-row\[data-recency="(\d+)"\]\{--kwr-rec-rgb:([^;]+);--kwr-rec-a:([0-9.]+)/gm)]
    .map((match) => ({ tier: Number(match[1]), rgb: match[2].split(',').map(Number), alpha: Number(match[3]) }))
  const containerTiers = [...CLIENT.matchAll(/:is\(\.kwr-[^\n]+?-group-row,\.kwr-[^\n]+?-workspace-row\)\[data-recency="(\d+)"\]\{--kwr-rec-rgb:([^;]+);--kwr-rec-a:([0-9.]+)/g)]
    .map((match) => ({ tier: Number(match[1]), rgb: match[2].split(',').map(Number), alpha: Number(match[3]) }))
  assert.equal(baseTiers.length, 16, 'the existing blue 16-tier ramp stays in place')
  assert.equal(containerTiers.length, 16, 'exactly sixteen container overrides are added')
  same(baseTiers.map((rule) => rule.tier), Array.from({ length: 16 }, (_, index) => index))
  same(containerTiers.map((rule) => rule.tier), Array.from({ length: 16 }, (_, index) => index))

  const hue = ([r, g, b]) => {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
    if (!d) return 0
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return (h * 60 + 360) % 360
  }
  const lightness = ([r, g, b]) => (Math.max(r, g, b) + Math.min(r, g, b)) / 510 * 100
  baseTiers.forEach((base, index) => {
    const amber = containerTiers[index]
    assert.notDeepEqual(amber.rgb, base.rgb, `tier ${index} container rgb differs from the base blue`)
    const h = hue(amber.rgb)
    assert.ok(h >= 35 && h <= 45, `tier ${index} is warm amber/bronze (hue ${h.toFixed(1)})`)
    assert.ok(Math.abs(lightness(amber.rgb) - lightness(base.rgb)) < 0.6, `tier ${index} preserves the blue HSL lightness ramp`)
    assert.ok(Math.abs(amber.alpha - base.alpha * 0.75) < 0.0006, `tier ${index} keeps the alpha ramp shape at 0.75x to meet dark-theme contrast`)
  })
  assert.deepEqual(baseTiers[0].rgb, [38, 112, 255], 'blue tier 0 is untouched')
  assert.deepEqual(baseTiers[15].rgb, [234, 244, 250], 'blue tier 15 is untouched')
  assert.deepEqual(containerTiers[0].rgb, [224, 167, 70], 'amber tier 0 starts near the warm gold target')
  assert.deepEqual(containerTiers[15].rgb, [248, 243, 236], 'amber tier 15 fades to a warm pale cream')

  assert.equal((CLIENT.match(/-row\[data-recency\]::before\{/g) || []).length, 1, 'the single ::before gradient wash is still shared through variables')
  const edgeLine = CLIENT.split('\n').find((line) => line.includes(':is(') && line.includes('[data-recency]{--kwr-rec-edge:'))
  assert.ok(edgeLine, 'container rows reset the hover/menu edge variable')
  const edge = edgeLine.match(/--kwr-rec-edge:rgba\((\d+),(\d+),(\d+),([0-9.]+)\)/).slice(1).map(Number)
  assert.ok(Math.max(...edge.slice(0, 3)) - Math.min(...edge.slice(0, 3)) <= 24, 'container hover edge is neutral gray, not blue')
  assert.ok(edge[0] >= 130 && edge[0] <= 180 && edge[3] >= 0.45, 'container hover edge is a visible medium gray')
  assert.ok(CLIENT.indexOf(edgeLine) > CLIENT.indexOf('.kwr-') && CLIENT.indexOf(':is(.kwr-') > CLIENT.indexOf('-row[data-recency="15"]{--kwr-rec-rgb:'), 'the overrides follow the base ramp in cascade order')
  assert.ok(CLIENT.includes('.kwr-sb-row[data-recency="0"]{--kwr-rec-rgb:38,112,255;--kwr-rec-a:0.520}'), 'the base blue rule is unchanged')
  assert.ok(CLIENT.includes("'--kwr-rec-edge'") === false, 'edge is still consumed only through the CSS variable')
})

test('homepage descriptions stay short and all nineteen panel copy keys remain in both locales', () => {
  const zhMeta = JSON.parse(fs.readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8')).meta
  const enMeta = JSON.parse(fs.readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8')).meta
  for (const [lang, meta] of [['zh', zhMeta], ['en', enMeta]]) {
    assert.equal(typeof meta.description, 'string')
    assert.ok(meta.description.length <= 60, `${lang} meta.description is a short line (${meta.description.length} chars)`)
    assert.equal(meta.description.includes('\n'), false, `${lang} meta.description has no hard line break`)
    assert.ok(meta.title && meta.detail, `${lang} title and detail stay present`)
  }

  const zhStart = CLIENT.indexOf('const ZH = {')
  const enStart = CLIENT.indexOf('const EN = {')
  const rpcStart = CLIENT.indexOf('// ------------------------------------------------------------------ rpc', enStart)
  const parseDict = (block) => {
    const result = new Map()
    for (const line of block.split('\n')) {
      const match = line.match(/^\s*'([^']+)':\s*'(.*)',$/)
      if (match) result.set(match[1], match[2])
    }
    return result
  }
  const zh = parseDict(CLIENT.slice(zhStart, enStart))
  const en = parseDict(CLIENT.slice(enStart, rpcStart))
  const keys = [
    'panel.hiddenHint', 'status.insecure', 'detail.overview.hint', 'scope.note', 'scope.unavailable',
    'pair.deviceOnly', 'pair.verifyDesc', 'pair.listenOff', 'pair.fingerprintHint', 'pair.loginHint',
    'group.deleteDetail', 'parent.workspacePartial', 'mapping.noLeak', 'pref.localOnly',
    'sidebar.groupUnavailable', 'sidebar.groupStale', 'sessions.emptyArchived', 'tree.empty', 'banner.mappings',
  ]
  for (const key of keys) {
    assert.equal(zh.has(key), true, `${key} keeps its zh entry`)
    assert.equal(en.has(key), true, `${key} keeps its en entry`)
    assert.ok(zh.get(key).length > 0 && zh.get(key).length <= 48, `${key} zh copy is concise (${zh.get(key).length} chars)`)
    assert.ok(en.get(key).length > 0 && en.get(key).length <= 110, `${key} en copy is concise (${en.get(key).length} chars)`)
  }
  for (const key of ['panel.syncEngine', 'panel.sidebarBeautify']) {
    assert.ok(zh.has(key) && en.has(key), `${key} is translated in both locales`)
  }
  assert.equal(zh.get('panel.syncEngine'), '同步引擎')
  assert.equal(zh.get('panel.sidebarBeautify'), '分组美化')
  assert.equal(zh.get('banner.mappings'), '待映射共享')
})

test('RelayPanel header has independent sync-engine and grouped-sidebar switches with rollback', () => {
  const start = CLIENT.indexOf('function RelayPanel(')
  const end = CLIENT.indexOf('function SessionArchive(', start)
  const panel = CLIENT.slice(start, end)
  assert.ok(start > 0 && end > start)
  assert.match(panel, /const \[syncEnabled, setSyncEnabled\] = useState\(true\)/)
  assert.match(panel, /const \[syncBusy, setSyncBusy\] = useState\(false\)/)
  assert.ok(panel.includes("const treeEnabled = relay.tree && typeof relay.tree.enabled === 'boolean' ? relay.tree.enabled : null"))
  assert.ok(panel.includes("if (typeof treeEnabled === 'boolean') setSyncEnabled(treeEnabled)"))
  assert.ok(panel.includes("const value = await remote('saveSettings', { patch: { enabled: next } })"))
  assert.ok(panel.includes('setSyncEnabled(previous)'), 'a failed save rolls the sync switch back')
  assert.ok(panel.includes('setActionError(describeError(error))'), 'a failed save reports the error')
  assert.ok(panel.includes("Switch({ on: syncEnabled, onToggle: toggleSync, label: t('panel.syncEngine'), disabled: syncBusy || !relay.tree })"))
  assert.ok(panel.includes("Switch({ on: sidebarOn, onToggle: (next) => sidebarPref.set(next), label: t('panel.sidebarBeautify') })"))
  assert.equal((panel.match(/-switch-chip/g) || []).length, 2, 'exactly two independent switch chips are rendered in the header')
  assert.match(CLIENT, /\.kwr-switch-chip\{display:inline-flex;align-items:center;gap:6px;padding:2px 6px 2px 9px\}/)
  assert.ok(CLIENT.includes("'sidebar.useNative': '恢复原生侧边栏'"), 'native-sidebar button copy stays unchanged')
  assert.ok(CLIENT.includes("'sidebar.enableGrouped': '启用分组侧边栏'"), 'grouped-sidebar button copy stays unchanged')
})
