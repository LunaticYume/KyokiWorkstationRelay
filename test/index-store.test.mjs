import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  baselineOf, emptyIndex, manifestOf, readIndex, recordLocal, recordLocalDelete,
  recordRemote, recordRemoteDelete, setBaseline, sweepTombstones, writeIndex,
} from '../src/index-store.js'

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-index-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('index round-trips through disk', (t) => {
  const dir = tmpDir(t)
  const index = emptyIndex('s1', 'dev-a')
  recordLocal(index, 'a.txt', { hash: 'h1', size: 1, mtime: 10 })
  writeIndex(dir, index)
  const read = readIndex(dir, 's1', 'dev-a')
  assert.equal(read.files['a.txt'].hash, 'h1')
  assert.equal(read.deviceId, 'dev-a')
})

test('a malformed or stale index rebuilds instead of failing', (t) => {
  const dir = tmpDir(t)
  fs.writeFileSync(path.join(dir, 'index.json'), '{"stateVersion":99,"files":{}}')
  const read = readIndex(dir, 's1', 'dev-a')
  assert.deepEqual(read.files, {})
  assert.equal(read.stateVersion, 1)

  fs.writeFileSync(path.join(dir, 'index.json'), 'not json at all')
  assert.deepEqual(readIndex(dir, 's1', 'dev-a').files, {})

  fs.rmSync(path.join(dir, 'index.json'))
  assert.deepEqual(readIndex(dir, 's1', 'dev-a').files, {})
})

test('local versions advance only when content changes', () => {
  const index = emptyIndex('s1', 'dev-a')
  const first = recordLocal(index, 'a.txt', { hash: 'h1', size: 1, mtime: 10 })
  assert.deepEqual(first.ver, { d: 'dev-a', c: 1 })
  const sameContent = recordLocal(index, 'a.txt', { hash: 'h1', size: 1, mtime: 99 })
  assert.deepEqual(sameContent.ver, { d: 'dev-a', c: 1 }, 'touch is not a new version')
  assert.equal(sameContent.mtime, 99, 'stat refreshed')
  const changed = recordLocal(index, 'a.txt', { hash: 'h2', size: 2, mtime: 100 })
  assert.deepEqual(changed.ver, { d: 'dev-a', c: 2 })
})

test('deletion is a tombstone that keeps the version chain going', () => {
  const index = emptyIndex('s1', 'dev-a')
  recordLocal(index, 'a.txt', { hash: 'h1', size: 1, mtime: 10 })
  const tomb = recordLocalDelete(index, 'a.txt')
  assert.equal(tomb.deleted, true)
  assert.equal(tomb.hash, null)
  assert.deepEqual(tomb.ver, { d: 'dev-a', c: 2 })
  assert.equal(manifestOf(index)['a.txt'], undefined, 'tombstones never travel as content')
})

test('remote records adopt the peer version marker', () => {
  const index = emptyIndex('s1', 'dev-a')
  recordRemote(index, 'b.txt', { hash: 'h9', size: 9, mtime: 5, ver: { d: 'dev-b', c: 7 } })
  assert.deepEqual(index.files['b.txt'].ver, { d: 'dev-b', c: 7 })
  recordRemoteDelete(index, 'b.txt', { ver: { d: 'dev-b', c: 8 } })
  assert.equal(index.files['b.txt'].deleted, true)
  assert.deepEqual(index.files['b.txt'].ver, { d: 'dev-b', c: 8 })
})

test('baselines are per peer and mark the peer healthy', () => {
  const index = emptyIndex('s1', 'dev-a')
  recordLocal(index, 'a.txt', { hash: 'h1', size: 1, mtime: 10 })
  setBaseline(index, 'peer-1', manifestOf(index))
  assert.equal(baselineOf(index, 'peer-1')['a.txt'].hash, 'h1')
  assert.ok(index.peers['peer-1'].lastSyncAt > 0)
  assert.equal(index.peers['peer-1'].lastError, null)
  assert.deepEqual(baselineOf(index, 'never'), {}, 'unknown peer has an empty baseline')
})

test('tombstone sweep drops expired entries only', () => {
  const index = emptyIndex('s1', 'dev-a')
  recordLocalDelete(index, 'old.txt')
  recordLocalDelete(index, 'fresh.txt')
  index.files['old.txt'].at = 0
  setBaseline(index, 'p', { 'old.txt': { hash: null } })
  const { removed } = sweepTombstones(index, 40 * 24 * 60 * 60 * 1000)
  assert.equal(removed, 1)
  assert.equal(index.files['old.txt'], undefined)
  assert.ok(index.files['fresh.txt'])
  assert.equal(index.baselines.p['old.txt'], undefined)
})

test('manifest carries only present files with hashes', () => {
  const index = emptyIndex('s1', 'dev-a')
  recordLocal(index, 'keep.txt', { hash: 'h1', size: 3, mtime: 1 })
  recordLocalDelete(index, 'gone.txt')
  const manifest = manifestOf(index)
  assert.deepEqual(Object.keys(manifest), ['keep.txt'])
  assert.equal(manifest['keep.txt'].hash, 'h1')
  assert.equal(manifest['keep.txt'].size, 3)
})
