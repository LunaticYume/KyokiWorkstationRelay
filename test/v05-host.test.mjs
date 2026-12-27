import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply as applyHost } from '../index.js'
import { closePairingWindows } from '../src/server.js'

const quiet = { info() {}, warn() {} }

async function withHost(t, { workspaces = [], config = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v05-'))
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
  const environmentIdOf = (entry, index) => entry.defaultEnvironmentId ?? `env-${entry.id ?? index}`
  const directories = new Map(workspaces.map((entry, index) => [environmentIdOf(entry, index), entry.path]))
  const registry = {
    list: () => workspaces.map((entry, index) => ({
      id: entry.id, defaultEnvironmentId: environmentIdOf(entry, index), title: entry.title ?? `W${index}`,
      sessionIds: entry.sessionIds ?? [], createdAt: null, updatedAt: null,
    })),
    environments: { mainDirectory: (id) => directories.get(id) },
  }
  mod.apply({
    logger: quiet,
    get: (key) => key === 'workspaceRegistry' ? registry : undefined,
    provide: (key, value) => provided.set(key, value),
    inject: (_names, factory) => factory({ typert: { register: () => async () => {} } }),
  }, { enabled: false, ...config })
  return { api: provided.get('relay'), home }
}

test('assignGroup resolves a registered workspace through its synced share record', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v05-group-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { api } = await withHost(t, { workspaces: [{ id: 'w1', path: dir, title: 'Project' }] })
  const share = await api.saveShare({ rootPath: dir, title: 'Project', workspaceId: 'w1' })
  assert.equal(share.ok, true)
  const group = await api.saveGroup({ title: 'Work' })
  assert.equal(group.ok, true)
  const assigned = await api.assignGroup({ kind: 'workspace', key: 'w1', groupId: group.groupId })
  assert.equal(assigned.ok, true)
  const tree = await api.tree()
  assert.equal(tree.workspaces.find((entry) => entry.id === 'w1').group, group.groupId)
  const v2 = (await api.partitions()).v2
  assert.equal(v2.workspaceMembers.w1.groupId, group.groupId, 'local explicit move mirrors the synced share group')
  assert.equal(v2.members[share.share.shareId].groupId, group.groupId)
})

test('collapsed is persisted on groups and returned by tree', async (t) => {
  const { api } = await withHost(t)
  const created = await api.saveGroup({ title: 'Folded' })
  const saved = await api.saveGroup({ groupId: created.groupId, patch: { collapsed: true } })
  assert.equal(saved.ok, true)
  assert.equal(saved.tree.groups.find((entry) => entry.id === created.groupId).collapsed, true)
  assert.equal((await api.tree()).groups.find((entry) => entry.id === created.groupId).collapsed, true)
  const ignored = await api.saveGroup({ groupId: created.groupId, patch: { collapsed: 'no' } })
  assert.equal(ignored.ok, true)
  assert.equal(ignored.tree.groups.find((entry) => entry.id === created.groupId).collapsed, true)
})

test('syncNow reports a missing share, a paused share and an already running pass truthfully', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v05-sync-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { api } = await withHost(t, { config: { enabled: true, scanIntervalSeconds: 3600 } })
  assert.deepEqual(await api.syncNow({ shareId: 'missing' }), { ok: false, error: "syncNow: no share 'missing'" })

  const paused = await api.saveShare({ rootPath: dir, title: 'Paused', syncEnabled: false })
  assert.equal(paused.ok, true)
  const skipped = await api.syncNow({ shareId: paused.share.shareId })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.ran, false)
  assert.equal(skipped.reason, 'disabled')

  const active = await api.saveShare({ rootPath: dir, title: 'Active', syncEnabled: true })
  assert.equal(active.ok, true)
  const first = api.syncNow({ shareId: active.share.shareId })
  const overlapping = await api.syncNow({ shareId: active.share.shareId })
  assert.equal(overlapping.ok, true)
  assert.equal(overlapping.ran, false)
  assert.equal(overlapping.reason, 'busy')
  const finished = await first
  assert.equal(finished.ok, true)
  assert.equal(finished.ran, true)
})
