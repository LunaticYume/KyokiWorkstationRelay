import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply as applyHost } from '../index.js'
import { closePairingWindows } from '../src/server.js'

const quiet = { info() {}, warn() {} }

async function withHost(t, { workspaces = [], config = {}, legacyLayout = null, partitions = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v06-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    closePairingWindows()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  })
  if (legacyLayout) {
    const file = path.join(home, 'storages', 'dsh-homepage', 'sidebar-layout.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(legacyLayout))
  }
  if (partitions) {
    const file = path.join(home, 'storages', 'kyoki-workstation-relay', 'partitions.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(partitions))
  }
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

test('nested groups support four levels, append order and atomic sibling-aware moves', async (t) => {
  const { api } = await withHost(t)
  const root = await api.saveGroup({ title: 'Root' })
  const second = await api.saveGroup({ title: 'Second root' })
  const child = await api.saveGroup({ title: 'Child', parentId: root.groupId })
  const grand = await api.saveGroup({ title: 'Grandchild', parentId: child.groupId })
  const great = await api.saveGroup({ title: 'Great-grandchild', parentId: grand.groupId })
  const child2 = await api.saveGroup({ title: 'Child 2', parentId: root.groupId })
  let tree = await api.tree()
  const byId = new Map(tree.groups.map((group) => [group.id, group]))
  assert.equal(byId.get(second.groupId).order, 1, 'new root appends after existing roots')
  assert.equal(byId.get(child.groupId).order, 0)
  assert.equal(byId.get(child2.groupId).order, 1, 'new siblings append')
  assert.equal(byId.get(grand.groupId).parentId, child.groupId)
  assert.equal(byId.get(great.groupId).parentId, grand.groupId)
  assert.equal(byId.get(child2.groupId).parentId, root.groupId)

  const rejected = await api.moveGroup({ groupId: root.groupId, parentId: great.groupId })
  assert.equal(rejected.ok, false, 'an ancestor cannot move under its own descendant')
  const badAnchor = await api.moveGroup({ groupId: child.groupId, parentId: root.groupId, beforeId: grand.groupId })
  assert.equal(badAnchor.ok, false, 'anchor must be a sibling under the target parent')

  const moved = await api.moveGroup({ groupId: grand.groupId, parentId: null, beforeId: second.groupId })
  assert.equal(moved.ok, true)
  tree = await api.tree()
  const after = new Map(tree.groups.map((group) => [group.id, group]))
  assert.equal(after.get(grand.groupId).parentId, null)
  assert.equal(after.get(grand.groupId).order, after.get(second.groupId).order - 1)
  assert.equal(after.get(great.groupId).parentId, grand.groupId, 'descendants keep their chain')
  assert.equal(after.get(child.groupId).parentId, root.groupId)
  const oldSiblings = tree.groups.filter((group) => group.parentId === child.groupId).sort((a, b) => a.order - b.order)
  assert.deepEqual(oldSiblings, [])
})

test('legacy expanded view is migrated once and sidebar preferences persist locally on the host', async (t) => {
  const legacyLayout = {
    version: 1, mode: 'native', groups: [{ id: 'legacy', title: 'Legacy', order: 0, collapsed: false }],
    members: {}, view: { expanded: { w1: false, w2: true, junk: 'no' } },
  }
  const { api, home } = await withHost(t, { legacyLayout, workspaces: [{ id: 'w1', path: 'E:\\One' }] })
  let tree = await api.tree()
  assert.deepEqual(tree.workspaceExpanded, { w1: false }, 'the legacy true import is immediately cleared by the one-time cleanup; explicit false survives')
  const clearedMarker = (await api.partitions()).v2.view.workspaceExpandedTrueCleared
  assert.equal(clearedMarker.cleared, 1, 'w2 was counted as cleared')
  const saved = await api.saveSidebarPreferences({ workspaceExpanded: { w1: true, w2: false, w3: true } })
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.workspaceExpanded, { w1: true, w2: false, w3: true })
  tree = await api.tree()
  assert.equal(tree.workspaceExpanded.w1, true)
  assert.equal((await api.saveSidebarPreferences({ workspaceExpanded: { w1: 'yes' } })).ok, false)
  const legacyFile = path.join(home, 'storages', 'dsh-homepage', 'sidebar-layout.json')
  fs.rmSync(legacyFile)
  const restarted = await withHost(t, { workspaces: [{ id: 'w1', path: 'E:\\One' }] })
  assert.equal(typeof restarted.api, 'object')
  const persisted = (await api.tree()).workspaceExpanded
  assert.equal(persisted.w1, true, 'later homepage file changes never overwrite the explicit local preference')
  const doc = (await api.partitions()).v2
  assert.deepEqual(doc.view.workspaceExpanded, persisted)
})

test('legacy workspaceExpanded true pins are cleared once while explicit false survives', async (t) => {
  const partitions = {
    version: 2, deviceId: 'test-device', lamport: 3, groups: {}, members: {}, workspaceMembers: {},
    view: { workspaceExpanded: { wa: true, wb: false, wc: 'junk' } },
    updatedAt: new Date().toISOString(),
  }
  const { api, home } = await withHost(t, {
    partitions,
    workspaces: [{ id: 'wa', path: 'E:\\A' }, { id: 'wb', path: 'E:\\B' }],
  })
  const tree = await api.tree()
  assert.deepEqual(tree.workspaceExpanded, { wb: false }, 'true pins are removed, explicit false kept, junk dropped')
  const doc = (await api.partitions()).v2
  assert.equal(doc.view.workspaceExpandedTrueCleared.cleared, 1)
  assert.equal(doc.view.workspaceExpandedTrueCleared.dropped, 1)

  const file = path.join(home, 'storages', 'kyoki-workstation-relay', 'partitions.json')
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
  onDisk.view.workspaceExpanded.wa = true
  fs.writeFileSync(file, JSON.stringify(onDisk))
  const again = await api.tree()
  assert.equal(again.workspaceExpanded.wa, true, 'the marker prevents the cleanup from ever rerunning')
})

test('group share candidates include descendants and bind the new share to its group', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v06-group-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const parent = path.join(base, 'Parent')
  const wa = path.join(parent, 'A')
  const wb = path.join(parent, 'B')
  const wc = path.join(wb, 'C')
  const wd = path.join(parent, 'D')
  for (const dir of [wa, wb, wc, wd]) fs.mkdirSync(dir, { recursive: true })
  const { api } = await withHost(t, { workspaces: [
    { id: 'wa', path: wa, title: 'A' }, { id: 'wb', path: wb, title: 'B' }, { id: 'wc', path: wc, title: 'C' }, { id: 'wd', path: wd, title: 'D' },
  ] })
  const root = await api.saveGroup({ title: 'Root' })
  const child = await api.saveGroup({ title: 'Child', parentId: root.groupId })
  const grand = await api.saveGroup({ title: 'Grand', parentId: child.groupId })
  await api.assignGroup({ kind: 'workspace', key: 'wb', groupId: child.groupId })
  await api.assignGroup({ kind: 'workspace', key: 'wc', groupId: grand.groupId })
  const candidate = await api.groupShareCandidate(root.groupId)
  assert.equal(candidate.ok, true, 'a parent with only descendant members can be registered')
  assert.equal(candidate.workspaceCount, 2)
  assert.equal(fs.realpathSync.native(candidate.candidate), fs.realpathSync.native(wb), 'common parent of B and B/C is B')
  assert.equal(candidate.overlapsExisting, false)
  const created = await api.createShare({ rootPath: candidate.candidate, title: 'Root', groupId: root.groupId })
  assert.equal(created.ok, true)
  const v2 = (await api.partitions()).v2
  assert.equal(v2.members[created.share.shareId].groupId, root.groupId, 'new share is bound to the synced group key')
  assert.equal((await api.tree()).groups.find((group) => group.id === root.groupId).title, 'Root')
})

test('moving a registered workspace updates both records and removing its share freezes the last group', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v06-mirror-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { api } = await withHost(t, { workspaces: [{ id: 'w1', path: dir, title: 'Mirror' }] })
  const share = await api.saveShare({ rootPath: dir, title: 'Mirror', workspaceId: 'w1' })
  const a = await api.saveGroup({ title: 'A' })
  const b = await api.saveGroup({ title: 'B' })
  await api.assignGroup({ kind: 'workspace', key: 'w1', groupId: a.groupId })
  await api.assignGroup({ kind: 'workspace', key: 'w1', groupId: b.groupId })
  let v2 = (await api.partitions()).v2
  assert.equal(v2.members[share.share.shareId].groupId, b.groupId)
  assert.equal(v2.workspaceMembers.w1.groupId, b.groupId)
  const removed = await api.removeShare(share.share.shareId)
  assert.equal(removed.ok, true)
  v2 = (await api.partitions()).v2
  assert.equal(v2.workspaceMembers.w1.groupId, b.groupId, 'removing the share keeps the last effective group locally')
  const tree = await api.tree()
  assert.equal(tree.workspaces.find((workspace) => workspace.id === 'w1').group, b.groupId)
})

test('sidebar view preferences validate atomically, persist locally and are returned with defaults', async (t) => {
  const { api } = await withHost(t)
  let tree = await api.tree()
  assert.deepEqual(tree.sidebarView, { kyokiEnabled: true, groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'default', overflowThreshold: 5 })
  const updated = await api.saveSidebarPreferences({ sidebarView: { kyokiEnabled: false, groupBy: 'workspace-tree', orderBy: 'manual', archivedFilter: 'only' } })
  assert.equal(updated.ok, true)
  assert.deepEqual(updated.sidebarView, { kyokiEnabled: false, groupBy: 'workspace-tree', orderBy: 'manual', archivedFilter: 'only', overflowThreshold: 5 })
  tree = await api.tree()
  assert.equal(tree.sidebarView.groupBy, 'workspace-tree')
  assert.equal(tree.sidebarView.archivedFilter, 'only')
  const rejected = await api.saveSidebarPreferences({ workspaceExpanded: { w1: true }, sidebarView: { groupBy: 'bogus' } })
  assert.equal(rejected.ok, false)
  tree = await api.tree()
  assert.equal(tree.sidebarView.groupBy, 'workspace-tree', 'invalid sidebarView did not partially apply')
  assert.equal(Object.hasOwn(tree.workspaceExpanded, 'w1'), false, 'workspaceExpanded in the same rejected patch is not written')
  const oldCall = await api.saveSidebarPreferences({ workspaceExpanded: { w1: true } })
  assert.equal(oldCall.ok, true)
  assert.equal(oldCall.workspaceExpanded.w1, true)
  assert.equal((await api.tree()).sidebarView.groupBy, 'workspace-tree')
  const v2 = (await api.partitions()).v2
  assert.equal(v2.view.sidebarView.kyokiEnabled, false)
})

test('sidebar overflowThreshold defaults to 5, clamps 3-50, falls back for non-numbers, and rejects atomically', async (t) => {
  const partitions = {
    version: 2, deviceId: 'test-device', lamport: 1, groups: {}, members: {}, workspaceMembers: {},
    view: { sidebarView: { overflowThreshold: 'many' } }, updatedAt: new Date().toISOString(),
  }
  const { api } = await withHost(t, { partitions })
  assert.equal((await api.tree()).sidebarView.overflowThreshold, 5, 'stored non-number values fall back to the default')

  const low = await api.saveSidebarPreferences({ sidebarView: { overflowThreshold: 1 } })
  assert.equal(low.ok, true)
  assert.equal(low.sidebarView.overflowThreshold, 3, 'below-range values clamp to 3')
  const high = await api.saveSidebarPreferences({ sidebarView: { overflowThreshold: 999 } })
  assert.equal(high.ok, true)
  assert.equal(high.sidebarView.overflowThreshold, 50, 'above-range values clamp to 50')
  const nonNumber = await api.saveSidebarPreferences({ sidebarView: { overflowThreshold: 'many' } })
  assert.equal(nonNumber.ok, true)
  assert.equal(nonNumber.sidebarView.overflowThreshold, 5, 'non-numbers fall back to 5')
  const rounded = await api.saveSidebarPreferences({ sidebarView: { overflowThreshold: 7.6 } })
  assert.equal(rounded.sidebarView.overflowThreshold, 8, 'fractional input rounds to an integer threshold')
  assert.equal((await api.tree()).sidebarView.overflowThreshold, 8)

  const rejected = await api.saveSidebarPreferences({ sidebarView: { overflowThreshold: 9, groupBy: 'bogus' } })
  assert.equal(rejected.ok, false)
  assert.equal((await api.tree()).sidebarView.overflowThreshold, 8, 'a rejected patch leaves the previous threshold intact')
  const persisted = (await api.partitions()).v2.view.sidebarView.overflowThreshold
  assert.equal(persisted, 8)
})

test('addParentGroup RPC inserts above an arbitrary-depth group without touching membership', async (t) => {
  const { api } = await withHost(t)
  const root = await api.saveGroup({ title: 'Root' })
  const child = await api.saveGroup({ title: 'Child', parentId: root.groupId })
  const grand = await api.saveGroup({ title: 'Grand', parentId: child.groupId })
  const great = await api.saveGroup({ title: 'Great', parentId: grand.groupId })
  const parent = await api.addParentGroup({ groupId: grand.groupId, title: 'New parent' })
  assert.equal(parent.ok, true)
  const tree = await api.tree()
  const byId = new Map(tree.groups.map((group) => [group.id, group]))
  assert.equal(byId.get(parent.newParentId).parentId, child.groupId)
  assert.equal(byId.get(grand.groupId).parentId, parent.newParentId)
  assert.equal(byId.get(great.groupId).parentId, grand.groupId)
  assert.equal(byId.get(parent.newParentId).order, 0)
  assert.equal(byId.get(grand.groupId).order, 0)
  assert.equal((await api.addParentGroup({ groupId: 'missing', title: 'X' })).ok, false)
  assert.equal((await api.addParentGroup({ groupId: root.groupId, title: '   ' })).ok, false)
})

test('peer mapping profiles link remote offers to local groups/workspaces without publishing absolute paths', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v08-map-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { api } = await withHost(t, { workspaces: [{ id: 'w1', path: dir, title: 'Local workspace' }] })
  const peer = await api.savePeer({ peerId: 'peer-a', kind: 'lan', label: 'Peer A', url: 'http://127.0.0.1:3999', token: 'local-' + 'test-token' })
  assert.equal(peer.ok, true)
  const localGroup = await api.saveGroup({ title: '本地名称' })
  let profiles = await api.savePeerMapping({
    peerId: 'peer-a', group: { remoteGroupId: 'remote-group', localGroupId: localGroup.groupId, aliasMode: 'remote', aliasLabel: '对端显示名' },
  })
  assert.equal(profiles.ok, true)
  assert.equal(profiles.peers[0].profile.groups['remote-group'].localGroupId, localGroup.groupId)
  profiles = await api.savePeerMapping({
    peerId: 'peer-a',
    share: { remoteShareId: 'remote-share', status: 'linked', localWorkspaceId: 'w1', localGroupId: localGroup.groupId, relativeDir: 'nested/w1', leafName: 'w1' },
  })
  assert.equal(profiles.ok, true)
  const linked = profiles.peers[0].profile.shares['remote-share']
  assert.equal(linked.status, 'linked')
  assert.equal(linked.localShareId, 'remote-share')
  assert.equal(linked.relativeDir, 'nested/w1')
  assert.equal(linked.leafName, 'w1')
  const tree = await api.tree()
  const share = tree.shares.find((entry) => entry.shareId === 'remote-share')
  assert.ok(share)
  assert.equal(share.workspaceId, 'w1')
  assert.equal(share.rootPath, fs.realpathSync.native(dir))
  assert.equal(tree.workspaces.find((entry) => entry.id === 'w1').group, localGroup.groupId)
  const canonical = await api.saveGroup({ groupId: localGroup.groupId, patch: { title: '本地名称' } })
  assert.equal(canonical.tree.groups.find((entry) => entry.id === localGroup.groupId).title, '本地名称', 'canonical local group name is not renamed by a remote alias')
})
