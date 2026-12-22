import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  addGroup, addParentGroup, applyLegacyPatch, assignShare, assignWorkspace, commonParentCandidate, deleteGroup, emptyDoc,
  ensureWorkspaceGroupingOnShare, groupForShare, groupForWorkspace, importLegacyHomepageLayout, isNestedPath, isV2,
  mergeDoc, migrateDoc, moveGroup, normalizeHierarchy, organize, projectLegacy, publishDoc, updateGroup, validateShareRoot,
} from '../src/groups.js'

const dev = 'dev-A'

const legacy = (over = {}) => ({
  version: 1,
  mode: 'native',
  groups: [
    { id: 'g1', title: '学习', color: '#6e56cf', icon: null, order: 0, collapsed: false },
    { id: 'g2', title: 'PCabout', color: '#0090ff', icon: null, order: 1, collapsed: false },
    { id: 'g3', title: 'Empty', color: null, icon: null, order: 2, collapsed: false },
  ],
  members: {
    'workspace-1': { group: 'g1', order: 0, hidden: false, alias: null },
    'workspace-2': { group: 'g2', order: 1 },
    'workspace-3': { group: 'g1', order: 2 },
    'workspace-unknown-group': { group: 'missing', order: 3 },
  },
  view: { density: 'cozy' },
  ...over,
})

test('v1 documents migrate into v2 keeping unknown members locally', () => {
  const v1 = { version: 1, groups: [{ id: 'g1', title: '学习', color: '#6e56cf', order: 0, collapsed: false }], members: { 'share-1': { group: 'g1', order: 0 }, w1: { group: 'g1', order: 0 }, ghost: { group: 'g1', order: 0 } }, view: { density: 'cozy' } }
  const doc = migrateDoc(v1, { deviceId: dev, shares: [{ shareId: 'share-1' }, { shareId: 'share-2', workspaceId: 'w1' }] })
  assert.equal(isV2(doc), true)
  assert.equal(doc.members['share-1'].groupId, 'g1')
  assert.equal(doc.members['share-2'].groupId, 'g1')
  assert.equal(doc.workspaceMembers.ghost.groupId, 'g1')
  assert.equal(doc.view.density, 'cozy')
  assert.equal(migrateDoc(doc, { deviceId: dev }).lamport, doc.lamport)
})

test('legacy layout data is imported once regardless of its mode (native included)', () => {
  const doc = emptyDoc(dev)
  const shares = [{ shareId: 's1', workspaceId: 'workspace-2' }]
  const res = importLegacyHomepageLayout(doc, legacy(), { deviceId: dev, shares, now: 1000 })
  assert.equal(res.imported, true)
  assert.equal(res.groupCount, 3)
  assert.equal(res.memberCount, 3, 'members pointing at unknown groups are skipped')
  const next = res.doc
  assert.deepEqual(Object.values(next.groups).map((g) => g.title).sort(), ['Empty', 'PCabout', '学习'])
  assert.equal(next.groups.g1.color, '#6e56cf')
  assert.equal(next.groups.g2.order, 1)
  assert.equal(next.groups.g1.origin.kind, 'local', 'everything is Relay-owned')
  assert.equal(groupForWorkspace(next, 'workspace-1', shares).title, '学习')
  assert.equal(groupForWorkspace(next, 'workspace-2', shares).title, 'PCabout')
  assert.equal(next.members['s1'].groupId, 'g2', 'a registered share workspace carries its grouping onto the synced key')
  assert.equal(next.workspaceMembers['workspace-3'].groupId, 'g1', 'unregistered workspaces stay local')
  assert.equal(next.workspaceMembers['workspace-unknown-group'], undefined)
})

test('legacy import is one-time: existing groups (even custom) are never overwritten', () => {
  const first = importLegacyHomepageLayout(emptyDoc(dev), legacy(), { deviceId: dev, now: 1000 }).doc
  const again = importLegacyHomepageLayout(first, legacy({ groups: [{ id: 'g1', title: '改过', color: null, order: 0 }] }), { deviceId: dev, now: 2000 })
  assert.equal(again.imported, false)
  assert.equal(again.doc.groups.g1.title, '学习')

  const custom = addGroup(emptyDoc(dev), { title: '我的' }, { deviceId: dev, now: 1 }).doc
  const skipped = importLegacyHomepageLayout(custom, legacy(), { deviceId: dev, now: 2000 })
  assert.equal(skipped.imported, false)
  assert.equal(Object.keys(skipped.doc.groups).length, 1)
})

test('legacy layout without groups or with malformed shape changes nothing', () => {
  for (const bad of [null, {}, { groups: [] }, { groups: 'nope', members: {} }]) {
    const res = importLegacyHomepageLayout(emptyDoc(dev), bad, { deviceId: dev })
    assert.equal(res.imported, false)
    assert.deepEqual(res.doc.groups, {})
  }
})

test('groups are independent: create, rename, recolor, reorder, parent and delete locally', () => {
  let doc = emptyDoc(dev)
  const p = addGroup(doc, { title: 'Parent', color: '#6e56cf', order: 1 }, { deviceId: dev, now: 1 })
  assert.equal(p.ok, true)
  const c = addGroup(p.doc, { title: 'Child', parentId: p.groupId }, { deviceId: dev, now: 2 })
  assert.equal(c.ok, true)
  const edited = updateGroup(c.doc, p.groupId, { title: 'Renamed', color: '#0090ff', order: 5 }, { deviceId: dev, now: 3 })
  assert.equal(edited.ok, true)
  assert.equal(edited.doc.groups[p.groupId].title, 'Renamed')
  assert.equal(edited.doc.groups[p.groupId].color, '#0090ff')
  assert.equal(edited.doc.groups[p.groupId].order, 5)
  const folded = updateGroup(edited.doc, p.groupId, { collapsed: true }, { deviceId: dev, now: 3.5 })
  assert.equal(folded.ok, true)
  assert.equal(folded.doc.groups[p.groupId].collapsed, true)
  assert.equal(updateGroup(folded.doc, p.groupId, { collapsed: 'yes' }, { deviceId: dev, now: 3.6 }).doc.groups[p.groupId].collapsed, true, 'non-boolean collapsed leaves the saved value alone')
  assert.equal(updateGroup(edited.doc, p.groupId, { parentId: c.groupId }, { deviceId: dev, now: 4 }).ok, false, 'cycles refused')
  const deleted = deleteGroup(edited.doc, p.groupId, { deviceId: dev, now: 5 }).doc
  assert.equal(deleted.groups[p.groupId].deleted, true)
  assert.equal(organize(deleted).orphans.includes(c.groupId), true, 'child becomes an orphan when its parent is deleted')
})

test('assigning workspaces and shares updates deterministic revisions', () => {
  let doc = addGroup(emptyDoc(dev), { title: 'G' }, { deviceId: dev, now: 1 }).doc
  const gid = Object.keys(doc.groups)[0]
  doc = assignWorkspace(doc, 'w1', gid, { deviceId: dev, now: 2 }).doc
  assert.equal(groupForWorkspace(doc, 'w1', []).id, gid)
  doc = assignShare(doc, 's1', gid, { deviceId: dev, now: 3 }).doc
  assert.equal(groupForShare(doc, 's1').id, gid)
  const same = assignShare(doc, 's1', gid, { deviceId: dev, now: 4 })
  assert.equal(same.changed, false, 'no-op assignment does not bump lamport')
  const cleared = assignShare(doc, 's1', null, { deviceId: dev, now: 5 }).doc
  assert.equal(groupForShare(cleared, 's1'), null)
})

test('registering a share carries the local workspace grouping onto the synced key', () => {
  let doc = addGroup(emptyDoc(dev), { title: 'G' }, { deviceId: dev, now: 1 }).doc
  const gid = Object.keys(doc.groups)[0]
  doc = assignWorkspace(doc, 'w1', gid, { deviceId: dev, now: 2 }).doc
  const carried = ensureWorkspaceGroupingOnShare(doc, { shareId: 's1', workspaceId: 'w1' }, { deviceId: dev, now: 3 })
  assert.equal(carried.changed, true)
  assert.equal(carried.doc.members.s1.groupId, gid)
  const again = ensureWorkspaceGroupingOnShare(carried.doc, { shareId: 's1', workspaceId: 'w1' }, { deviceId: dev, now: 4 })
  assert.equal(again.changed, false)
})

test('publishDoc discloses members and their groups, clearing tombstone titles', () => {
  let doc = importLegacyHomepageLayout(emptyDoc(dev), legacy(), { deviceId: dev, shares: [{ shareId: 's1', workspaceId: 'workspace-1' }, { shareId: 's2', workspaceId: 'workspace-2' }], now: 1000 }).doc
  const pub = publishDoc(doc, ['s1'])
  assert.deepEqual(Object.keys(pub.members), ['s1'])
  assert.equal(pub.groups.g1.title, '学习')
  assert.equal(pub.groups.g2, undefined, 'unrelated group not disclosed')
  assert.equal(JSON.stringify(pub).includes('PCabout'), false)
  assert.equal(JSON.stringify(pub).includes('workspace-1'), false, 'local workspace ids never published')
  doc = deleteGroup(doc, 'g1', { deviceId: dev, now: 2000 }).doc
  const pub2 = publishDoc(doc, ['s1'])
  assert.equal(pub2.groups.g1.deleted, true)
  assert.equal(pub2.groups.g1.title, '', 'tombstone title cleared')
})

test('mergeDoc is deterministic, order independent, idempotent and never revives tombstones', () => {
  const a = importLegacyHomepageLayout(emptyDoc('dev-A'), legacy(), { deviceId: 'dev-A', shares: [{ shareId: 's1', workspaceId: 'workspace-1' }], now: 1000 }).doc
  const bMerged = mergeDoc(emptyDoc('dev-B'), publishDoc(a, ['s1']), { deviceId: 'dev-B' }).doc
  assert.equal(groupForShare(bMerged, 's1').title, '学习')
  assert.equal(Object.keys(bMerged.workspaceMembers).length, 0, 'local memberships stay local')
  const gid = 'g1'
  const bDel = deleteGroup(bMerged, gid, { deviceId: 'dev-B', now: 2000 }).doc
  const mergedAB = mergeDoc(a, publishDoc(bDel, ['s1']), { deviceId: 'dev-A' }).doc
  const mergedBA = mergeDoc(bDel, publishDoc(a, ['s1']), { deviceId: 'dev-B' }).doc
  assert.equal(mergedAB.groups[gid].deleted, true)
  assert.equal(mergedBA.groups[gid].deleted, true)
  assert.equal(JSON.stringify(mergedAB.groups[gid]), JSON.stringify(mergedBA.groups[gid]))
  assert.equal(mergeDoc(mergedAB, publishDoc(bDel, ['s1']), { deviceId: 'dev-A' }).changed, false)
})

test('same revision tie-breaks on device id', () => {
  const remote = { version: 2, deviceId: 'dev-Z', lamport: 5, groups: { g1: { id: 'g1', title: 'remote', parentId: null, order: 0, rev: { c: 5, d: 'dev-Z' }, deleted: false } }, members: {} }
  const local = { ...emptyDoc('dev-A'), lamport: 5, groups: { g1: { id: 'g1', title: 'local', parentId: null, order: 0, rev: { c: 5, d: 'dev-A' }, deleted: false } } }
  assert.equal(mergeDoc(local, remote, { deviceId: 'dev-A' }).doc.groups.g1.title, 'remote')
})

test('addParentGroup inserts a new parent in place and keeps the whole subtree', () => {
  let doc = emptyDoc(dev)
  const a = addGroup(doc, { title: 'A' }, { deviceId: dev, now: 1 })
  const b = addGroup(a.doc, { title: 'B' }, { deviceId: dev, now: 2 })
  const child = addGroup(b.doc, { title: 'A-child', parentId: a.groupId }, { deviceId: dev, now: 3 })
  const grand = addGroup(child.doc, { title: 'A-grandchild', parentId: child.groupId }, { deviceId: dev, now: 4 })
  doc = grand.doc
  const added = addParentGroup(doc, a.groupId, { title: 'Parent of A' }, { deviceId: dev, now: 5 })
  assert.equal(added.ok, true)
  const parent = added.doc.groups[added.newParentId]
  assert.equal(parent.parentId, null, 'new parent takes the old group parent')
  assert.equal(parent.order, 0, 'new parent takes the old group position among siblings')
  assert.equal(added.doc.groups[a.groupId].parentId, added.newParentId)
  assert.equal(added.doc.groups[a.groupId].order, 0)
  assert.equal(added.doc.groups[b.groupId].parentId, null)
  assert.equal(added.doc.groups[b.groupId].order, 1, 'old sibling shifts after the inserted parent')
  assert.equal(added.doc.groups[child.groupId].parentId, a.groupId, 'children and grandchildren keep their parents')
  assert.equal(added.doc.groups[grand.groupId].parentId, child.groupId)
  assert.equal(addParentGroup(doc, 'missing', { title: 'X' }, { deviceId: dev, now: 6 }).ok, false)
  assert.equal(addParentGroup(doc, a.groupId, { title: '  ' }, { deviceId: dev, now: 6 }).ok, false)
})

test('arbitrary-depth creation, sibling append order and atomic reparenting keep descendants intact', () => {
  let doc = emptyDoc(dev)
  const a = addGroup(doc, { title: 'A' }, { deviceId: dev, now: 1 })
  const b = addGroup(a.doc, { title: 'B', parentId: a.groupId }, { deviceId: dev, now: 2 })
  const c = addGroup(b.doc, { title: 'C', parentId: b.groupId }, { deviceId: dev, now: 3 })
  const d = addGroup(c.doc, { title: 'D', parentId: c.groupId }, { deviceId: dev, now: 4 })
  const e = addGroup(d.doc, { title: 'E', parentId: a.groupId }, { deviceId: dev, now: 5 })
  doc = e.doc
  assert.equal(doc.groups[b.groupId].order, 0, 'B is the first child of A')
  assert.equal(doc.groups[e.groupId].order, 1, 'E appends after B under A')
  const moved = moveGroup(doc, c.groupId, { parentId: null, beforeId: a.groupId }, { deviceId: dev, now: 6 })
  assert.equal(moved.ok, true)
  assert.equal(moved.doc.groups[c.groupId].parentId, null)
  assert.equal(moved.doc.groups[d.groupId].parentId, c.groupId, 'descendant chain survives the parent move')
  assert.equal(moved.doc.groups[a.groupId].order, 1, 'root sibling order is renumbered after insertion')
  assert.equal(moveGroup(moved.doc, a.groupId, { parentId: b.groupId }, { deviceId: dev, now: 7 }).ok, false, 'moving under own descendant is refused')
})

test('mergeDoc keeps tombstones terminal and deterministically breaks concurrent parent cycles', () => {
  const group = (id, parentId, rev, deleted = false) => ({
    id, title: deleted ? '' : id, parentId, order: 0, color: null, icon: null, collapsed: false,
    origin: { kind: 'local', key: null }, rev: { c: rev, d: rev % 2 ? 'dev-A' : 'dev-B' }, deleted, updatedAt: new Date(rev * 1000).toISOString(),
  })
  const tomb = { ...emptyDoc('dev-B'), lamport: 2, groups: { g1: group('g1', null, 2, true) } }
  const live = { ...emptyDoc('dev-A'), lamport: 5, groups: { g1: group('g1', null, 5, false) } }
  assert.equal(mergeDoc(live, tomb, { deviceId: 'dev-A' }).doc.groups.g1.deleted, true, 'a newer live revision cannot revive a tombstone')
  assert.equal(mergeDoc(tomb, live, { deviceId: 'dev-A' }).doc.groups.g1.deleted, true)

  const base = { ...emptyDoc('dev-A'), lamport: 1, groups: { gx: group('gx', null, 1), gy: group('gy', null, 1) } }
  const sideA = { ...base, deviceId: 'dev-A', lamport: 3, groups: { gx: group('gx', 'gy', 3), gy: group('gy', null, 1) } }
  const sideB = { ...base, deviceId: 'dev-B', lamport: 4, groups: { gx: group('gx', null, 1), gy: group('gy', 'gx', 4) } }
  const fragmentA = { version: 2, lamport: 3, groups: { gx: sideA.groups.gx }, members: {} }
  const fragmentB = { version: 2, lamport: 4, groups: { gy: sideB.groups.gy }, members: {} }
  const ab = mergeDoc(sideA, fragmentB, { deviceId: 'dev-A' }).doc
  const ba = mergeDoc(sideB, fragmentA, { deviceId: 'dev-B' }).doc
  for (const merged of [ab, ba]) {
    assert.equal(merged.groups.gx.parentId, null, 'smallest id in the cycle is promoted to root')
    assert.equal(merged.groups.gy.parentId, 'gx')
  }
  const dirty = { groups: { a: { ...group('a', 'b', 1) }, b: { ...group('b', 'c', 1) }, c: { ...group('c', 'a', 1) } } }
  const clean = normalizeHierarchy(dirty.groups)
  assert.equal(clean.changed, true)
  assert.equal(clean.groups.a.parentId, null)
  assert.equal(clean.groups.b.parentId, 'c')
  assert.equal(clean.groups.c.parentId, 'a')
})

test('legacy savePartitions patch still projects v1 for old callers', () => {
  const res = applyLegacyPatch(emptyDoc(dev), { groups: [{ title: 'G' }], view: { density: 'cozy' } }, { deviceId: dev, now: 10 })
  assert.equal(res.ok, true)
  const projected = projectLegacy(res.doc)
  assert.equal(projected.groups.length, 1)
  assert.ok(projected.groups[0].id)
  assert.equal(projected.view.density, 'cozy')
})

test('path helpers: nesting, roots and common parent candidates', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-groups-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const projA = path.join(base, 'group', 'projA')
  const projB = path.join(base, 'group', 'projB')
  fs.mkdirSync(projA, { recursive: true })
  fs.mkdirSync(projB, { recursive: true })
  assert.equal(isNestedPath('E:\\Work\\a', 'E:\\Work\\a\\b'), true)
  assert.equal(isNestedPath('E:\\Work\\a', 'E:\\Work\\ab'), false)
  assert.equal(isNestedPath('e:\\work\\A', 'E:\\Work\\a'), true)
  assert.equal(fs.realpathSync.native(commonParentCandidate([projA, projB])), fs.realpathSync.native(path.join(base, 'group')))
  assert.equal(commonParentCandidate(['E:\\One\\a', 'D:\\Two\\b']), null)
  assert.equal(commonParentCandidate(['E:\\a', 'E:\\b']), null)
  assert.equal(commonParentCandidate([projA]), fs.realpathSync.native(path.join(base, 'group')))
  assert.equal(validateShareRoot(projA, []).ok, true)
  assert.equal(validateShareRoot(projA, [base]).ok, false)
  assert.equal(validateShareRoot(base, [projA]).ok, false)
  assert.equal(validateShareRoot('E:\\', []).ok, false)
  assert.equal(validateShareRoot('relative/path', []).ok, false)
  assert.equal(validateShareRoot(path.join(base, 'missing'), []).ok, false)
})
