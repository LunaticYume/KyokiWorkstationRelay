import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptyRemoteMeta, mergePartitions, mergeShares, publishedMeta, reconcileMappings,
} from '../src/metadata-sync.js'

const share = (over = {}) => ({
  shareId: 's1',
  title: 'Project',
  rootPath: 'E:\\Work\\proj',
  mode: 'send-receive',
  syncEnabled: true,
  rules: { docs: 'exclude' },
  workspaceId: 'w1',
  peers: [{ peerId: 'p1', direction: 'both' }],
  updatedAt: 100,
  ...over,
})

test('publishedMeta never carries a path, workspace binding or peer list', () => {
  const meta = publishedMeta({
    deviceId: 'dev-a',
    partitions: { groups: [{ id: 'g1', title: 'Work' }], members: { s1: { group: 'g1', order: 0 } } },
    shares: [share()],
    at: 500,
  })
  const serialised = JSON.stringify(meta)
  assert.equal(serialised.includes('rootPath'), false, 'no rootPath key')
  assert.equal(serialised.includes('E:\\\\Work'), false, 'no local path value')
  assert.equal(serialised.includes('workspaceId'), false, 'workspace ids are device-local')
  assert.equal(serialised.includes('"peers"'), false, 'peer bindings are device-local')
  assert.equal(meta.shares[0].shareId, 's1')
  assert.deepEqual(meta.shares[0].rules, { docs: 'exclude' })
  assert.equal(meta.deviceId, 'dev-a')
})

test('mergePartitions adopts a group only the peer knows', () => {
  const local = { version: 1, groups: [{ id: 'g1', title: 'Mine', order: 0 }], members: {}, view: {}, updatedAt: 100 }
  const remote = { at: 200, groups: [{ id: 'g2', title: 'Theirs', order: 1 }], members: { s1: { group: 'g2', order: 0 } } }
  const { doc, changed } = mergePartitions(local, remote)
  assert.equal(changed, true)
  assert.deepEqual(doc.groups.map((g) => g.id), ['g1', 'g2'])
  assert.equal(doc.members.s1.group, 'g2')
})

test('mergePartitions keeps local presentation when the peer is older', () => {
  const local = { version: 1, groups: [{ id: 'g1', title: 'Current', order: 0 }], members: {}, view: { density: 'cozy' }, updatedAt: 500 }
  const remote = { at: 100, groups: [{ id: 'g1', title: 'Stale', order: 0 }], members: {} }
  const { doc, changed } = mergePartitions(local, remote)
  assert.equal(changed, false)
  assert.equal(doc.groups[0].title, 'Current')
  assert.deepEqual(doc.view, { density: 'cozy' }, 'view stays local')
})

test('mergePartitions takes the newer title from the peer', () => {
  const local = { version: 1, groups: [{ id: 'g1', title: 'Old', order: 0 }], members: {}, view: {}, updatedAt: 100 }
  const remote = { at: 300, groups: [{ id: 'g1', title: 'New', order: 2 }], members: {} }
  const { doc, changed } = mergePartitions(local, remote)
  assert.equal(changed, true)
  assert.equal(doc.groups[0].title, 'New')
  assert.equal(doc.groups[0].order, 2)
})

test('mergeShares never rewrites a local rootPath', () => {
  const local = [share({ rootPath: 'E:\\Work\\proj', updatedAt: 100 })]
  const remote = {
    deviceId: 'dev-b',
    at: 200,
    shares: [{ shareId: 's1', title: 'Renamed', mode: 'send-only', syncEnabled: false, rules: {}, updatedAt: 200 }],
  }
  const { shares, changed } = mergeShares(local, remote, { fromPeerId: 'B' })
  assert.equal(changed, true)
  assert.equal(shares[0].rootPath, 'E:\\Work\\proj', 'the path stays this device\'s own')
  assert.equal(shares[0].workspaceId, 'w1', 'the workspace binding stays local')
  assert.equal(shares[0].title, 'Renamed')
  assert.equal(shares[0].mode, 'send-only')
  assert.equal(shares[0].syncEnabled, false)
})

test('an older peer document does not roll a share back', () => {
  const local = [share({ title: 'Newer', updatedAt: 900 })]
  const remote = { at: 100, shares: [{ shareId: 's1', title: 'Older', updatedAt: 100 }] }
  const { shares, changed } = mergeShares(local, remote, { fromPeerId: 'B' })
  assert.equal(changed, false)
  assert.equal(shares[0].title, 'Newer')
})

test('a share this device has never mapped becomes pending, not a guessed path', () => {
  const remote = {
    deviceId: 'dev-b',
    at: 200,
    shares: [{ shareId: 'unknown-1', title: 'Their Project', mode: 'send-only', updatedAt: 200 }],
  }
  const { shares, pending, changed } = mergeShares([], remote, { fromPeerId: 'B' })
  assert.equal(changed, false, 'nothing is written without a local path')
  assert.equal(shares.length, 0)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].shareId, 'unknown-1')
  assert.equal(pending[0].title, 'Their Project')
  assert.equal(pending[0].fromPeerId, 'B')
  assert.equal(pending[0].fromDevice, 'dev-b')
})

test('reconcileMappings drops mapped and dismissed entries and keeps the freshest', () => {
  const existing = [
    { shareId: 'a', at: 1 },
    { shareId: 'mapped', at: 2 },
    { shareId: 'b', at: 3 },
  ]
  const incoming = [
    { shareId: 'b', at: 9, title: 'fresher' },
    { shareId: 'c', at: 4 },
  ]
  const next = reconcileMappings(existing, incoming, ['mapped', 'a'])
  assert.deepEqual(next.map((entry) => entry.shareId), ['b', 'c'])
  assert.equal(next[0].title, 'fresher', 'the newer offer wins')
})

test('mergePartitions tolerates an empty or foreign remote document', () => {
  const local = { version: 1, groups: [], members: {}, view: {}, updatedAt: 0 }
  assert.equal(mergePartitions(local, null).changed, false)
  assert.equal(mergePartitions(local, emptyRemoteMeta()).changed, false)
  assert.deepEqual(mergePartitions(local, {}).doc.groups, [])
})

test('an unknown share id from two peers shows the most recent offer', () => {
  const fromA = { deviceId: 'dev-a', at: 100, shares: [{ shareId: 'x', title: 'From A', updatedAt: 100 }] }
  const fromB = { deviceId: 'dev-b', at: 200, shares: [{ shareId: 'x', title: 'From B', updatedAt: 200 }] }
  const first = mergeShares([], fromA, { fromPeerId: 'A' }).pending
  const merged = reconcileMappings(first, mergeShares([], fromB, { fromPeerId: 'B' }).pending, [])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].title, 'From B')
  assert.equal(merged[0].fromPeerId, 'B')
})
