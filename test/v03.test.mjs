import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply as applyHost } from '../index.js'
import { createMetastore } from '../src/metastore.js'
import { claimPairingCode, closePairingWindows, createPeerServer, openPairingWindow } from '../src/server.js'

const quiet = { info() {}, warn() {} }
const clone = (value) => JSON.parse(JSON.stringify(value))

async function withHost(t, { services = {}, config = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v03-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    closePairingWindows()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  })
  const mod = await import('../index.js')
  const provided = new Map()
  const ctx = {
    logger: quiet,
    get: (key) => (key in services ? services[key] : undefined),
    provide: (key, value) => provided.set(key, value),
    inject: (_names, factory) => factory({ typert: { register: () => async () => {} } }),
  }
  mod.apply(ctx, { enabled: false, ...config })
  return { api: provided.get('relay'), home, storeRoot: path.join(home, 'storages', 'kyoki-workstation-relay') }
}

function registry(paths) {
  const environmentIdOf = (entry, index) => entry.defaultEnvironmentId ?? `env-${entry.id ?? index}`
  const directories = new Map(paths.map((entry, index) => [environmentIdOf(entry, index), entry.path]))
  return {
    list: () => paths.map((entry, index) => ({
      id: entry.id, defaultEnvironmentId: environmentIdOf(entry, index), title: entry.title ?? `W${index}`,
      sessionIds: [], createdAt: null, updatedAt: null,
    })),
    environments: { mainDirectory: (id) => directories.get(id) },
  }
}

test('pairing is device-level: zero shares still get a code, reissuing revokes the previous one', async (t) => {
  const { api } = await withHost(t)
  assert.equal((await api.shares()).shares.length, 0)
  const first = await api.pairingOpen()
  assert.equal(first.ok, true)
  assert.equal(first.shareId, undefined)
  const second = await api.pairingOpen()
  assert.equal(second.ok, true)
  assert.equal(claimPairingCode(first.code), null, 'reissuing invalidates the earlier code')
  const claimed = claimPairingCode(second.code)
  assert.ok(claimed)
})

test('legacy grouping is handed over once from the old data file and stays after it disappears', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v03-group-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const legacy = {
    version: 1,
    mode: 'native',
    groups: [{ id: 'g-study', title: '学习', color: '#6e56cf', icon: null, order: 0 }, { id: 'g-empty', title: 'Empty', color: null, icon: null, order: 1 }],
    members: { w1: { group: 'g-study', order: 0 } },
  }
  const { api, home } = await withHost(t, {
    services: {
      workspaceRegistry: registry([{ id: 'w1', path: path.join(dir, 'p1'), title: 'P1' }]),
    },
  })
  const legacyFile = path.join(home, 'storages', 'dsh-homepage', 'sidebar-layout.json')
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true })
  fs.writeFileSync(legacyFile, JSON.stringify(legacy))
  const first = await api.tree()
  assert.equal(first.groupSource, 'local')
  assert.equal(first.migratedFrom, 'dsh-homepage/sidebar-layout.json')
  assert.deepEqual(first.groups.map((g) => g.id).sort(), ['g-empty', 'g-study'])
  assert.equal(first.workspaces[0].group, 'g-study')

  // The old data file is removed before the "restart": the groups must survive.
  fs.rmSync(legacyFile)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const mod = await import('../index.js')
    const provided = new Map()
    mod.apply({
      logger: quiet,
      get: (key) => key === 'workspaceRegistry' ? registry([{ id: 'w1', path: path.join(dir, 'p1'), title: 'P1' }]) : undefined,
      provide: (key, value) => provided.set(key, value),
      inject: (_names, factory) => factory({ typert: { register: () => async () => {} } }),
    }, { enabled: false })
    const api2 = provided.get('relay')
    const offline = await api2.tree()
    assert.equal('homepageOffline' in offline, false, 'no homepage coupling remains in the tree payload')
    assert.deepEqual(offline.groups.map((g) => g.title).sort(), ['Empty', '学习'])
    assert.equal(offline.workspaces[0].group, 'g-study', 'membership survived the old data file being removed')
    assert.equal(offline.groupSource, 'local')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('group share candidate, nested share rejection and group assignment', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v03-share-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const projA = path.join(base, 'group', 'a')
  const projB = path.join(base, 'group', 'b')
  fs.mkdirSync(projA, { recursive: true })
  fs.mkdirSync(projB, { recursive: true })
  const { api } = await withHost(t, {
    services: { workspaceRegistry: registry([{ id: 'w1', path: projA }, { id: 'w2', path: projB }]) },
  })
  const created = await api.saveGroup({ title: 'Mine' })
  assert.equal(created.ok, true)
  const groupId = created.groupId
  await api.assignGroup({ kind: 'workspace', key: 'w1', groupId })
  await api.assignGroup({ kind: 'workspace', key: 'w2', groupId })
  const candidate = await api.groupShareCandidate(groupId)
  assert.equal(candidate.ok, true)
  assert.equal(fs.realpathSync.native(candidate.candidate), fs.realpathSync.native(path.join(base, 'group')))

  const share = await api.createShare({ rootPath: candidate.candidate, title: 'Mine' })
  assert.equal(share.ok, true)
  const nested = await api.createShare({ rootPath: projA, title: 'Nested' })
  assert.equal(nested.ok, false, 'a directory inside an existing share is refused')
  const root = await api.createShare({ rootPath: path.parse(base).root })
  assert.equal(root.ok, false, 'filesystem roots are refused')

  const removed = await api.removeGroup(groupId)
  assert.equal(removed.ok, true)
  const tree = await api.tree()
  assert.equal(tree.groups.some((g) => g.id === groupId), false)
  assert.equal(tree.shares.length, 1, 'deleting a group never deletes shares')
})

// --------------------------------------------------------------- sessions
function sessionFixtures(tag, count) {
  const sources = new Map()
  const rootId = `session-${tag}`
  const events = Array.from({ length: count }, (_, seq) => ({ type: 'message', seq, time: 1700000000000 + seq, data: { text: `${tag}-${seq}` } }))
  sources.set(rootId, { header: { version: 4, id: rootId, createdAt: 1700000000000, cwd: 'E:\\proj', isSeeded: true }, events })
  const childId = `sub-${tag}`
  sources.set(childId, {
    header: { version: 4, id: childId, createdAt: 1700000001000, cwd: 'E:\\proj', parentSession: rootId, origin: 'subagent', delegationDepth: 1 },
    events: [{ type: 'message', seq: 0, time: 1700000001000, data: { text: `${tag}-child` } }],
  })
  return { rootId, sources }
}

function fakePersistence(sources) {
  return {
    async list() {
      return [...sources.values()].map(({ header, events }) => ({ header: clone(header), revision: 1, eventCount: events.length }))
    },
    async open(id, mode) {
      assert.equal(mode, 'read')
      const source = sources.get(id)
      if (!source) throw new Error(`no such session ${id}`)
      return {
        header: clone(source.header),
        inheritedEventCount: 0,
        async read() {
          return { events: source.events.map(clone), eventState: { lastSeq: source.events.length - 1 } }
        },
        async close() {},
      }
    },
  }
}

function fakeSessionData(records) {
  return {
    async create(id, meta, options) {
      const record = { id, meta, seed: clone(options?.seed ?? []) }
      records.push(record)
      return { async flush() {}, async close() {} }
    },
  }
}

test('session export imports into the archive, is idempotent, and takeover forks a new DSH session', async (t) => {
  const { rootId, sources } = sessionFixtures('alpha', 3)
  const created = []
  const { api } = await withHost(t, { services: { sessionPersistence: fakePersistence(sources), sessionData: fakeSessionData(created) } })

  const list = await api.sessionList()
  assert.equal(list.ok, true)
  assert.ok(list.local.some((entry) => entry.sessionId === rootId))
  assert.equal(list.archived.length, 0)

  const exported = await api.sessionExport({ rootSessionId: rootId })
  assert.equal(exported.ok, true, exported.error)
  assert.equal(exported.archive.result, 'imported')
  assert.equal(exported.manifest.sessions.length, 2, 'root plus its descendant')
  const second = await api.sessionExport({ rootSessionId: rootId })
  assert.equal(second.archive.result, 'noop', 're-exporting the same unit is idempotent')

  const listed = await api.sessionList()
  assert.equal(listed.archived.length, 1)
  assert.equal(listed.archived[0].rootSessionId, rootId)

  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v03-takeover-'))
  t.after(() => fs.rmSync(target, { recursive: true, force: true }))
  const taken = await api.sessionTakeover({ rootSessionId: rootId, targetPath: target })
  assert.equal(taken.ok, true, taken.error)
  assert.notEqual(taken.forkSessionId, rootId, 'takeover creates a brand new session id')
  assert.equal(created.length, 1)
  assert.equal(created[0].meta.cwd, fs.realpathSync.native(target), 'cwd rewritten to the target workspace')
  assert.deepEqual(created[0].seed, sources.get(rootId).events, 'events preserved verbatim')
  const again = await api.sessionTakeover({ rootSessionId: rootId, targetPath: target })
  assert.equal(again.ok, false, 'takeover only happens once')
})

test('sessions push to and pull from a paired LAN peer', async (t) => {
  const alpha = sessionFixtures('alpha', 3)
  const beta = sessionFixtures('beta', 2)
  const hostA = await withHost(t, { services: { sessionPersistence: fakePersistence(alpha.sources) } })
  const hostB = await withHost(t, { services: { sessionPersistence: fakePersistence(beta.sources) } })

  // B exports its own session into its archive.
  const exportedB = await hostB.api.sessionExport({ rootSessionId: beta.rootId })
  assert.equal(exportedB.ok, true, exportedB.error)
  // A exports its own too.
  const exportedA = await hostA.api.sessionExport({ rootSessionId: alpha.rootId })
  assert.equal(exportedA.ok, true, exportedA.error)

  // Start B's peer HTTP service against B's store root.
  const storeB = createMetastore(hostB.storeRoot)
  const serverB = createPeerServer({ store: storeB, engine: { deviceId: 'dev-B', scanShare: async () => {} }, config: {}, logger: quiet })
  const boundB = await serverB.start({ host: '127.0.0.1', port: 0 })
  t.after(() => serverB.stop())
  const urlB = `http://127.0.0.1:${boundB.port}`

  const share = await hostB.api.saveShare({ rootPath: 'E:\\proj', title: 'proj' })
  assert.equal(share.ok, true)
  const window = openPairingWindow({ shareId: share.share.shareId })
  const pairResponse = await fetch(urlB + '/relay/peer/pair', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId: 'dev-A', label: 'A', url: 'http://127.0.0.1:9' }),
  })
  assert.equal(pairResponse.status, 201)
  const { token } = await pairResponse.json()
  const saved = await hostA.api.savePeer({ kind: 'lan', label: 'B', url: urlB, token })
  assert.equal(saved.ok, true)

  const pulled = await hostA.api.sessionPullFromPeer({ peerId: saved.peer.peerId })
  assert.equal(pulled.ok, true, pulled.error)
  const pulledBeta = pulled.results.find((entry) => entry.rootSessionId === beta.rootId)
  assert.equal(pulledBeta.result, 'imported')
  const listAfterPull = await hostA.api.sessionList()
  assert.ok(listAfterPull.archived.some((unit) => unit.rootSessionId === beta.rootId), 'pulled session arrived in A archive')
  assert.ok(listAfterPull.archived.some((unit) => unit.rootSessionId === alpha.rootId))

  const pushed = await hostA.api.sessionPushToPeer({ peerId: saved.peer.peerId, rootSessionId: alpha.rootId })
  assert.equal(pushed.ok, true, pushed.error)
  assert.equal(pushed.result.result, 'imported')
  const listB = await hostB.api.sessionList()
  assert.ok(listB.archived.some((unit) => unit.rootSessionId === alpha.rootId), 'pushed session arrived in B archive')
  assert.ok(listB.archived.some((unit) => unit.rootSessionId === beta.rootId))
})
