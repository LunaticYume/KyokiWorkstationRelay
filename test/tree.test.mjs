import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

function fakeContext(services = {}) {
  const provided = new Map()
  const remoteContributions = []
  const ctx = {
    logger: { info() {}, warn() {} },
    get: (key) => (key in services ? services[key] : undefined),
    provide: (key, value) => provided.set(key, value),
    inject: (names, factory) => factory({ typert: { register: (c) => { remoteContributions.push(c); return async () => {} } } }),
    provided,
    remoteContributions,
  }
  return ctx
}

function workspaceRegistry(entries) {
  const environmentIdOf = (entry, index) => entry.defaultEnvironmentId ?? `env-${entry.id ?? index}`
  const directories = new Map(entries.map((entry, index) => [environmentIdOf(entry, index), entry.path]))
  return {
    list: () => entries.map((entry, index) => ({
      id: entry.id,
      defaultEnvironmentId: environmentIdOf(entry, index),
      title: entry.title,
      sessionIds: entry.sessionIds ?? [],
      createdAt: null,
      updatedAt: null,
    })),
    environments: { mainDirectory: (id) => directories.get(id) },
  }
}

async function withPlugin(t, services = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-tree-'))
  process.env.DSH_HOME = home
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const mod = await import('../index.js')
  const ctx = fakeContext(services)
  mod.apply(ctx, { enabled: false })
  return { mod, api: ctx.provided.get('relay'), home }
}

const legacyLayout = {
  version: 1,
  mode: 'native',
  groups: [
    { id: 'g1', title: '学习', color: '#6e56cf', order: 0, collapsed: false },
    { id: 'g2', title: 'PCabout', color: '#0090ff', order: 1, collapsed: true },
  ],
  members: {
    w1: { group: 'g1', order: 0 },
    w2: { group: 'g2', order: 1 },
    ghost: { group: 'g9', order: 2 },
  },
  view: {},
  updatedAt: 111,
}

function writeLegacyLayout(home, layout = legacyLayout) {
  const file = path.join(home, 'storages', 'dsh-homepage', 'sidebar-layout.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(layout))
  return file
}

test('one-time legacy hand-over imports groups even when the old data says mode native', async (t) => {
  const { api, home } = await withPlugin(t, {
    workspaceRegistry: workspaceRegistry([
      { id: 'w1', path: 'E:\\A', title: 'A' },
      { id: 'w2', path: 'E:\\B', title: 'B' },
      { id: 'w3', path: 'E:\\C', title: 'C' },
    ]),
  })
  // Before the layout file exists, the plugin owns an empty grouping.
  const before = await api.tree()
  assert.equal(before.groupSource, 'none')
  assert.deepEqual(before.groups, [])

  writeLegacyLayout(home)
  const tree = await api.tree()
  assert.equal(tree.ok, true)
  assert.equal(tree.groupSource, 'local')
  assert.equal(tree.migratedFrom, 'dsh-homepage/sidebar-layout.json')
  assert.deepEqual(tree.groups.map((group) => group.id), ['g1', 'g2'])
  assert.equal(tree.groups[0].color, '#6e56cf')
  assert.equal(tree.groups[1].collapsed, true)
  const byId = Object.fromEntries(tree.workspaces.map((workspace) => [workspace.id, workspace]))
  assert.equal(byId.w1.group, 'g1')
  assert.equal(byId.w2.group, 'g2')
  assert.equal(byId.w3.group, null)
})

test('after the hand-over the old file is irrelevant: deleting or editing it changes nothing', async (t) => {
  const { api, home } = await withPlugin(t, {
    workspaceRegistry: workspaceRegistry([{ id: 'w1', path: 'E:\\A', title: 'A' }, { id: 'w2', path: 'E:\\B', title: 'B' }]),
  })
  const file = writeLegacyLayout(home)
  const first = await api.tree()
  assert.equal(first.groups.length, 2)
  fs.rmSync(file)
  const afterDelete = await api.tree()
  assert.deepEqual(afterDelete.groups.map((group) => group.title), ['学习', 'PCabout'])
  writeLegacyLayout(home, { ...legacyLayout, groups: [{ id: 'g1', title: '篡改', color: null, order: 0 }], members: {} })
  const afterEdit = await api.tree()
  assert.equal(afterEdit.groups.find((group) => group.id === 'g1').title, '学习', 'the imported copy is the only truth')
  assert.equal(afterEdit.workspaces.find((workspace) => workspace.id === 'w1').group, 'g1')
})

test('no homepage service is ever consulted, even if one is present', async (t) => {
  let calls = 0
  const { api } = await withPlugin(t, {
    workspaceRegistry: workspaceRegistry([{ id: 'w1', path: 'E:\\A', title: 'A' }]),
    homepage: {
      sidebarLayout: async () => { calls += 1; return { layout: legacyLayout, at: 1 } },
      projects: async () => { calls += 1; return [] },
    },
  })
  const tree = await api.tree()
  assert.equal(calls, 0, 'homepage API must not be touched')
  assert.deepEqual(tree.groups, [])
  assert.equal(tree.groupSource, 'none')
})

test('own partitions can be edited and are reflected in the tree', async (t) => {
  const { api } = await withPlugin(t, {
    workspaceRegistry: workspaceRegistry([{ id: 'w1', path: 'E:\\A', title: 'A' }]),
  })
  await api.savePartitions({ groups: [{ id: 'own', title: 'Own', order: 0 }], members: { w1: { group: 'own', order: 0 } } })
  const tree = await api.tree()
  assert.equal(tree.groupSource, 'local')
  assert.deepEqual(tree.groups.map((group) => group.id), ['own'])
  assert.equal(tree.workspaces[0].group, 'own')
})

test('tree merges share health, peer metadata and counts', async (t) => {
  const { api } = await withPlugin(t, {
    workspaceRegistry: workspaceRegistry([{ id: 'w1', path: 'E:\\A', title: 'A' }]),
  })
  await api.saveShare({ shareId: 's1', title: 'A', rootPath: 'E:\\A', workspaceId: 'w1' })
  await api.savePeer({ peerId: 'p1', kind: 'local-path', label: 'P1', root: 'E:\\B' })
  const tree = await api.tree()
  const share = tree.shares.find((entry) => entry.shareId === 's1')
  assert.ok(share, 'share listed')
  assert.ok('health' in share, 'health key present even before the first scan')
  const peer = tree.peers.find((entry) => entry.peerId === 'p1')
  assert.equal(peer.address, 'E:\\B')
  assert.equal(peer.hasToken, false)
  assert.equal(tree.counts.shares, 1)
  assert.equal(tree.counts.sharesEnabled, 1)
  assert.equal(tree.workspaces[0].shareId, 's1')
})

test('arrays over the cap are truncated and flagged', async (t) => {
  const many = Array.from({ length: 501 }, (_, index) => ({ id: `w${index}`, path: `E:\\${index}`, title: `T${index}` }))
  const { api } = await withPlugin(t, { workspaceRegistry: workspaceRegistry(many) })
  const tree = await api.tree()
  assert.equal(tree.workspaces.length, 500)
  assert.equal(tree.truncated.workspaces, true)
  assert.equal(tree.truncated.shares, false)
})

test('the typert contribution exposes group, account and session endpoints', async (t) => {
  const { mod } = await withPlugin(t, {})
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-tree2-'))
  process.env.DSH_HOME = home2
  t.after(() => fs.rmSync(home2, { recursive: true, force: true }))
  const ctx = fakeContext({})
  mod.apply(ctx, { enabled: false })
  const contribution = ctx.remoteContributions[0]
  const ids = contribution.invocations.map((invocation) => invocation.id)
  for (const method of ['tree', 'shareDirs', 'setTreeRule', 'saveGroup', 'migrateLegacyGrouping', 'accountInfo', 'saveSettings', 'sessionList', 'archiveAllSessions']) {
    assert.ok(ids.includes('@local/kyoki-workstation-relay#relay/' + method), method + ' exposed')
  }
  assert.equal(ids.some((id) => id.endsWith('/relay/importHomepage')), false, 'old homepage endpoint removed')
})
