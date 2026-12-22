import assert from 'node:assert/strict'
import test from 'node:test'
import { OP, isInbound, nextBaseline, plan } from '../src/diff.js'

const H = (s) => s.padEnd(64, '0')

test('identical sides plan nothing', () => {
  const local = { 'a.txt': { hash: H('1'), size: 1, mtime: 1, ver: { d: 'x', c: 1 } } }
  const remote = { 'a.txt': { hash: H('1'), size: 1, mtime: 1, ver: { d: 'x', c: 1 } } }
  const result = plan({ local, remote, baseline: { 'a.txt': { hash: H('1') } } })
  assert.deepEqual(result.operations, [])
})

test('a local edit only pushes', () => {
  const result = plan({
    local: { 'a.txt': { hash: H('2'), size: 2, mtime: 20, ver: { d: 'x', c: 2 } } },
    remote: { 'a.txt': { hash: H('1'), size: 1, mtime: 10, ver: { d: 'y', c: 1 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(result.operations.length, 1)
  assert.equal(result.operations[0].op, OP.PUSH)
  assert.equal(result.operations[0].rel, 'a.txt')
})

test('a remote edit only pulls', () => {
  const result = plan({
    local: { 'a.txt': { hash: H('1'), size: 1, mtime: 10, ver: { d: 'x', c: 1 } } },
    remote: { 'a.txt': { hash: H('2'), size: 2, mtime: 20, ver: { d: 'y', c: 2 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(result.operations[0].op, OP.PULL)
})

test('both sides edited is a conflict, not a guess', () => {
  const result = plan({
    local: { 'a.txt': { hash: H('2'), size: 2, mtime: 20, ver: { d: 'x', c: 2 } } },
    remote: { 'a.txt': { hash: H('3'), size: 3, mtime: 30, ver: { d: 'y', c: 2 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(result.operations[0].op, OP.CONFLICT)
  assert.equal(result.operations[0].localHash, H('2'))
  assert.equal(result.operations[0].remoteHash, H('3'))
})

test('a new file on either side transfers without a baseline', () => {
  const pushed = plan({ local: { 'new.txt': { hash: H('9'), size: 9, mtime: 5, ver: { d: 'x', c: 1 } } }, remote: {}, baseline: {} })
  assert.equal(pushed.operations[0].op, OP.PUSH)
  const pulled = plan({ local: {}, remote: { 'new.txt': { hash: H('9'), size: 9, mtime: 5, ver: { d: 'y', c: 1 } } }, baseline: {} })
  assert.equal(pulled.operations[0].op, OP.PULL)
})

test('local deletion propagates as a delete when the peer is unchanged', () => {
  const result = plan({
    local: { 'a.txt': { hash: null, deleted: true, ver: { d: 'x', c: 2 } } },
    remote: { 'a.txt': { hash: H('1'), size: 1, mtime: 10, ver: { d: 'y', c: 1 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(result.operations[0].op, OP.PUSH_DELETE)
})

test('remote deletion pulls a delete', () => {
  const result = plan({
    local: { 'a.txt': { hash: H('1'), size: 1, mtime: 10, ver: { d: 'x', c: 1 } } },
    remote: {},
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(result.operations[0].op, OP.PULL_DELETE)
})

test('delete racing a modification restores the file instead of losing it', () => {
  const localDeleted = plan({
    local: { 'a.txt': { hash: null, deleted: true, ver: { d: 'x', c: 2 } } },
    remote: { 'a.txt': { hash: H('3'), size: 3, mtime: 30, ver: { d: 'y', c: 2 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(localDeleted.operations[0].op, OP.PULL)
  assert.equal(localDeleted.operations[0].resurrected, 'local-deleted')

  const remoteDeleted = plan({
    local: { 'a.txt': { hash: H('2'), size: 2, mtime: 20, ver: { d: 'x', c: 2 } } },
    remote: {},
    baseline: { 'a.txt': { hash: H('1') } },
  })
  assert.equal(remoteDeleted.operations[0].op, OP.PUSH)
  assert.equal(remoteDeleted.operations[0].resurrected, 'remote-deleted')
})

test('direction filters the plan and off yields nothing', () => {
  const args = {
    local: { 'a.txt': { hash: H('2'), size: 2, mtime: 20, ver: { d: 'x', c: 2 } } },
    remote: { 'b.txt': { hash: H('4'), size: 4, mtime: 40, ver: { d: 'y', c: 1 } } },
    baseline: { 'a.txt': { hash: H('1') } },
  }
  assert.deepEqual(plan({ ...args, direction: 'send' }).operations.map((o) => o.op), [OP.PUSH])
  assert.deepEqual(plan({ ...args, direction: 'receive' }).operations.map((o) => o.op), [OP.PULL])
  assert.deepEqual(plan({ ...args, direction: 'off' }).operations, [])
  assert.equal(plan(args).operations.length, 2)
})

test('deletions sort before writes', () => {
  const result = plan({
    local: { 'z.txt': { hash: null, deleted: true, ver: { d: 'x', c: 1 } }, 'a.txt': { hash: H('5'), size: 5, mtime: 1, ver: { d: 'x', c: 1 } } },
    remote: { 'z.txt': { hash: H('1'), size: 1, mtime: 1, ver: { d: 'y', c: 1 } } },
    baseline: { 'z.txt': { hash: H('1') } },
  })
  assert.equal(result.operations[0].op, OP.PUSH_DELETE)
  assert.equal(result.operations[1].op, OP.PUSH)
})

test('isInbound marks only the operations that write locally', () => {
  assert.equal(isInbound(OP.PULL), true)
  assert.equal(isInbound(OP.PULL_DELETE), true)
  assert.equal(isInbound(OP.PUSH), false)
  assert.equal(isInbound(OP.CONFLICT), false)
})

test('nextBaseline advances only agreed paths and skips pending conflicts', () => {
  const local = { 'a.txt': { hash: H('1'), ver: { d: 'x', c: 1 } }, 'b.txt': { hash: H('2'), ver: { d: 'x', c: 2 } } }
  const remote = { 'a.txt': { hash: H('1'), ver: { d: 'y', c: 1 } }, 'b.txt': { hash: H('3'), ver: { d: 'y', c: 2 } } }
  const baseline = nextBaseline({ local, remote, pendingConflicts: ['b.txt'] })
  assert.deepEqual(Object.keys(baseline), ['a.txt'])
  assert.equal(baseline['a.txt'].hash, H('1'))
})
