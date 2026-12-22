import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createQueue, queueKey } from '../src/queue.js'

function tmpFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-queue-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'queue.jsonl')
}

const op = (over = {}) => ({ id: 'a', shareId: 's1', peerId: 'p1', op: 'push', rel: 'x.txt', size: 1, mtime: 0, ...over })

test('enqueue persists and reloads across instances', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a' }))
  queue.enqueue(op({ id: 'b', rel: 'y.txt' }))
  assert.equal(queue.size(), 2)

  const reloaded = createQueue(file)
  assert.equal(reloaded.size(), 2)
  assert.deepEqual(reloaded.all().map((e) => e.id).sort(), ['a', 'b'])
})

test('re-enqueueing the same key keeps one entry and its backoff', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a', size: 1 }))
  queue.fail('a', 'network down')
  const retried = queue.enqueue(op({ id: 'a', size: 9 }))
  assert.equal(queue.size(), 1)
  assert.equal(retried.size, 9, 'payload refreshed')
  assert.equal(retried.attempts, 1, 'history kept')
  assert.ok(retried.notBefore > 0, 'backoff kept')
})

test('fail backs off exponentially and ready() respects it', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a' }))
  const now = Date.now()
  assert.equal(queue.ready(now).length, 1)

  const first = queue.fail('a', 'boom', { baseDelayMs: 1000, now })
  assert.equal(first.attempts, 1)
  assert.ok(first.notBefore >= now + 1000)
  assert.equal(queue.ready(now).length, 0, 'backoff hides it')
  assert.equal(queue.ready(now + 1000).length, 1)

  const second = queue.fail('a', 'boom', { baseDelayMs: 1000, now })
  assert.ok(second.notBefore >= now + 2000, 'delay doubled')
  const capped = queue.fail('a', 'boom', { baseDelayMs: 1000, maxDelayMs: 1500, now })
  assert.ok(capped.notBefore <= now + 1500 + 5, 'delay capped')
})

test('settle removes the entry and persists the removal', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a' }))
  assert.equal(queue.settle('a'), true)
  assert.equal(queue.size(), 0)
  assert.equal(queue.settle('a'), false, 'settling twice is harmless')
  assert.equal(createQueue(file).size(), 0, 'removal is durable')
})

test('wake clears backoff for one peer only', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a', peerId: 'p1' }))
  queue.enqueue(op({ id: 'b', peerId: 'p2' }))
  queue.fail('a', 'x', { baseDelayMs: 60000 })
  queue.fail('b', 'x', { baseDelayMs: 60000 })
  assert.equal(queue.wake('p1'), 1)
  const statuses = Object.fromEntries(queue.all().map((e) => [e.id, e.notBefore]))
  assert.equal(statuses.a, 0)
  assert.ok(statuses.b > 0)
})

test('dropWhere prunes a removed share', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a', shareId: 's1' }))
  queue.enqueue(op({ id: 'b', shareId: 's2' }))
  assert.equal(queue.dropWhere((e) => e.shareId === 's1'), 1)
  assert.deepEqual(queue.all().map((e) => e.id), ['b'])
})

test('a torn trailing line is ignored instead of poisoning the queue', (t) => {
  const file = tmpFile(t)
  fs.writeFileSync(file, JSON.stringify(op({ id: 'a' })) + '\n{"id":"b","shareId"')
  const queue = createQueue(file)
  assert.equal(queue.size(), 1)
  assert.equal(queue.all()[0].id, 'a')
})

test('snapshot is bounded and UI-safe', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  for (let i = 0; i < 5; i += 1) queue.enqueue(op({ id: `e${i}`, rel: `f${i}.txt` }))
  const snapshot = queue.snapshot(3)
  assert.equal(snapshot.length, 3)
  for (const entry of snapshot) assert.equal(typeof entry.lastError, 'object')
})

test('queueKey is stable and collision-free across fields', () => {
  assert.equal(queueKey('s', 'p', 'push', 'a/b'), queueKey('s', 'p', 'push', 'a/b'))
  assert.notEqual(queueKey('s', 'p', 'push', 'a/b'), queueKey('s', 'p', 'pull', 'a/b'))
  assert.notEqual(queueKey('s', 'p', 'push', 'a/b'), queueKey('s', 'q', 'push', 'a/b'))
})

test('backoff and wake survive queue restarts', (t) => {
  const file = tmpFile(t)
  const now = 1_700_000_000_000
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a' }))
  const failed = queue.fail('a', 'offline', { baseDelayMs: 5000, now })

  const restored = createQueue(file)
  assert.equal(restored.ready(now).length, 0)
  assert.equal(restored.ready(failed.notBefore).length, 1)
  assert.equal(restored.all()[0].attempts, 1)
  assert.equal(restored.wake('p1'), 1)

  const woken = createQueue(file)
  assert.equal(woken.all()[0].notBefore, 0)
  assert.equal(woken.ready(now).length, 1)
})

test('independent instances do not overwrite each other on settle or retry', (t) => {
  const file = tmpFile(t)
  const now = 1_700_000_000_000
  const first = createQueue(file)
  const second = createQueue(file)
  first.enqueue(op({ id: 'a' }))
  second.enqueue(op({ id: 'b', rel: 'b.txt' }))
  first.fail('a', 'offline', { baseDelayMs: 60000, now })

  assert.deepEqual(second.ready(now).map((entry) => entry.id), ['b'])
  assert.equal(first.settle('a'), true)
  second.enqueue(op({ id: 'c', rel: 'c.txt' }))
  assert.deepEqual(createQueue(file).all().map((entry) => entry.id).sort(), ['b', 'c'])
})

test('a failed append never changes the in-memory queue state', (t) => {
  const file = tmpFile(t)
  const queue = createQueue(file)
  queue.enqueue(op({ id: 'a' }))
  queue.fail('a', 'offline', { baseDelayMs: 60000, now: 1000 })
  const before = queue.all()
  const append = fs.appendFileSync
  fs.appendFileSync = () => {
    throw new Error('disk full')
  }
  try {
    assert.throws(() => queue.enqueue(op({ id: 'b' })), /disk full/)
    assert.throws(() => queue.fail('a', 'again'), /disk full/)
    assert.throws(() => queue.settle('a'), /disk full/)
    assert.throws(() => queue.wake('p1'), /disk full/)
  } finally {
    fs.appendFileSync = append
  }
  assert.deepEqual(queue.all(), before)
  assert.deepEqual(createQueue(file).all(), before)
})
