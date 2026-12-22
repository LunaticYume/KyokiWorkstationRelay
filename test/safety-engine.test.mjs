import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { createEngine, ensureDeviceId } from '../src/engine.js'
import { localPathEndpoint } from '../src/endpoints/local-path.js'
import { hashBuffer } from '../src/hash.js'
import { readIndex } from '../src/index-store.js'
import { createMetastore } from '../src/metastore.js'

const quiet = { info() {}, warn() {} }

function write(dir, rel, content) {
  const abs = path.join(dir, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
}

function read(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8')
}

function exists(dir, rel) {
  return fs.existsSync(path.join(dir, rel))
}

function setup(t, { wrapA = null } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-e2e-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const dirA = path.join(base, 'A')
  const dirB = path.join(base, 'B')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirB, { recursive: true })

  const storeA = createMetastore(path.join(base, 'storeA'))
  const storeB = createMetastore(path.join(base, 'storeB'))
  const idA = ensureDeviceId(storeA)
  const idB = ensureDeviceId(storeB)
  const shareId = 'share-1'
  const share = { shareId, title: 'proj', rootPath: dirA, mode: 'send-receive', syncEnabled: true, rules: {} }
  storeA.writeShares({ version: 1, shares: [share] })
  storeB.writeShares({ version: 1, shares: [{ ...share, rootPath: dirB }] })
  storeA.writePeers({ version: 1, peers: [{ peerId: 'B', kind: 'local-path', label: 'B', root: dirB, enabled: true }] })
  storeB.writePeers({ version: 1, peers: [{ peerId: 'A', kind: 'local-path', label: 'A', root: dirA, enabled: true }] })

  const config = { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 }
  const engineA = createEngine({
    store: storeA,
    config,
    deviceId: idA.deviceId,
    endpoints: {
      'local-path': (peer) => {
        const real = localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root })
        return wrapA ? wrapA(real, peer) : real
      },
    },
    logger: quiet,
  })
  const engineB = createEngine({
    store: storeB,
    config,
    deviceId: idB.deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: quiet,
  })
  const peerB = { peerId: 'B', kind: 'local-path', label: 'B', root: dirB, enabled: true }
  return { base, dirA, dirB, engineA, engineB, shareId, storeA, storeB, share, peerB }
}

function indexOfA(env) {
  return readIndex(path.join(env.storeA.root, 'shares', env.shareId), env.shareId, env.engineA.deviceId)
}

function ledgerOf(env) {
  const file = path.join(env.storeA.root, 'conflicts.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
}

// ------------------------------------------------------------ scan integrity

test('an incomplete local scan withholds tombstones, keeps hashing and surfaces incomplete', async (t) => {
  const env = setup(t)
  write(env.dirA, 'locked/secret.txt', 'important')
  write(env.dirA, 'root.txt', 'root')
  await env.engineA.cycle()
  assert.equal(read(env.dirB, 'locked/secret.txt'), 'important')
  assert.equal(read(env.dirB, 'root.txt'), 'root')

  const lockedAbs = path.resolve(env.dirA, 'locked')
  const originalReaddir = fs.readdirSync
  fs.readdirSync = function (candidate, ...args) {
    if (path.resolve(String(candidate)) === lockedAbs) {
      const error = new Error('EACCES: permission denied')
      error.code = 'EACCES'
      throw error
    }
    return originalReaddir.call(fs, candidate, ...args)
  }
  try {
    write(env.dirA, 'new.txt', 'written while locked dir is unreadable')
    await env.engineA.cycle()
  } finally {
    fs.readdirSync = originalReaddir
  }

  const index = indexOfA(env)
  assert.equal(index.files['locked/secret.txt']?.deleted, undefined, 'no tombstone for the unseen file')
  assert.equal(typeof index.files['locked/secret.txt']?.hash, 'string', 'old hash is preserved')
  assert.equal(index.files['new.txt']?.deleted, undefined)
  assert.equal(index.files['new.txt']?.hash, hashBuffer(Buffer.from('written while locked dir is unreadable')), 'candidates still hash')
  assert.equal(exists(env.dirA, 'locked/secret.txt'), true)
  assert.equal(exists(env.dirB, 'locked/secret.txt'), true)
  assert.equal(read(env.dirB, 'new.txt'), 'written while locked dir is unreadable')

  const health = env.engineA.status().shares[0]
  assert.equal(health.incomplete, true)
  assert.match(health.lastError, /scan incomplete/)
  assert.match(health.lastError, /unreadable/)
  const inspected = await env.engineA.inspectShare(env.shareId)
  assert.equal(inspected.complete, true, 'the directory is readable again')

  await env.engineA.cycle()
  const after = env.engineA.status().shares[0]
  assert.equal(after.incomplete, false)
  assert.equal(after.lastError, null)
  assert.equal(exists(env.dirA, 'locked/secret.txt'), true)
})

test('a failed stat during scan withholds tombstones', async (t) => {
  const env = setup(t)
  write(env.dirA, 'busy.txt', 'locked by another app')
  await env.engineA.cycle()
  assert.equal(read(env.dirB, 'busy.txt'), 'locked by another app')

  const busyAbs = path.resolve(env.dirA, 'busy.txt')
  const originalStat = fs.statSync
  fs.statSync = function (candidate, ...args) {
    if (path.resolve(String(candidate)) === busyAbs) {
      const error = new Error('EBUSY: resource busy')
      error.code = 'EBUSY'
      throw error
    }
    return originalStat.call(fs, candidate, ...args)
  }
  try {
    await env.engineA.cycle()
  } finally {
    fs.statSync = originalStat
  }
  const index = indexOfA(env)
  assert.equal(index.files['busy.txt']?.deleted, undefined)
  assert.equal(env.engineA.status().shares[0].incomplete, true)
  assert.equal(exists(env.dirA, 'busy.txt'), true)
})

// ------------------------------------------------------ remote listing gate

test('an incomplete remote listing skips deletions and absence-based conflicts, with a warning', async (t) => {
  const control = { incomplete: false }
  const env = setup(t, {
    wrapA: (real) => ({
      ...real,
      async list() {
        const map = await real.list()
        if (control.incomplete) {
          map.complete = false
          map.errors = ['simulated unreadable subdirectory on peer']
        }
        return map
      },
    }),
  })
  write(env.dirA, 'keep.txt', 'keep me')
  write(env.dirA, 'stay.txt', 'stay')
  await env.engineA.cycle()
  assert.equal(read(env.dirB, 'keep.txt'), 'keep me')
  assert.equal(read(env.dirB, 'stay.txt'), 'stay')

  // The remote lost keep.txt and gained a new file.
  fs.rmSync(path.join(env.dirB, 'keep.txt'))
  write(env.dirB, 'from-b.txt', 'hello from B')

  control.incomplete = true
  const summary = await env.engineA.exchange(env.share, env.peerB, 'both')
  assert.equal(summary.incomplete, true)
  assert.match(summary.warning, /incomplete/)
  assert.equal(summary.pausedDeletes, undefined)
  assert.equal(exists(env.dirA, 'keep.txt'), true, 'incomplete listing never deletes the local file')
  assert.equal(read(env.dirA, 'keep.txt'), 'keep me')
  assert.equal(read(env.dirA, 'from-b.txt'), 'hello from B', 'non-delete pulls still work')
  assert.equal(exists(env.dirB, 'keep.txt'), false)

  const peer = env.engineA.status().shares[0].peers.find((entry) => entry.peerId === 'B')
  assert.equal(peer.incomplete, true)
  assert.match(peer.warning, /incomplete/)
  assert.equal(peer.failed, 0)
  assert.ok(indexOfA(env).baselines.B['keep.txt'], 'baseline for the withheld delete is not advanced')

  control.incomplete = false
  await env.engineA.cycle()
  assert.equal(exists(env.dirA, 'keep.txt'), false, 'a complete listing lets the small delete proceed')
})

test('a local-path listing reports incomplete when a subdirectory cannot be read', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-listing-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'root')
  fs.mkdirSync(path.join(root, 'locked'), { recursive: true })
  fs.writeFileSync(path.join(root, 'ok.txt'), 'ok')
  fs.writeFileSync(path.join(root, 'locked', 'hidden.txt'), 'hidden')
  const endpoint = localPathEndpoint({ id: 'L', root })

  const clean = await endpoint.list()
  assert.equal(clean.complete, true)
  assert.equal(clean.has('locked/hidden.txt'), true)

  const lockedAbs = path.resolve(root, 'locked')
  const originalReaddir = fs.readdirSync
  fs.readdirSync = function (candidate, ...args) {
    if (path.resolve(String(candidate)) === lockedAbs) {
      const error = new Error('EACCES: permission denied')
      error.code = 'EACCES'
      throw error
    }
    return originalReaddir.call(fs, candidate, ...args)
  }
  try {
    const partial = await endpoint.list()
    assert.equal(partial.complete, false)
    assert.equal(partial.has('ok.txt'), true)
    assert.equal(partial.has('locked/hidden.txt'), false)
    assert.ok(partial.errors.length >= 1)
  } finally {
    fs.readdirSync = originalReaddir
  }
})

// ---------------------------------------------------------- path collisions

test('remote Report.md colliding with local report.md is blocked with zero writes', async (t) => {
  const env = setup(t)
  write(env.dirA, 'report.md', 'local lower')
  await env.engineA.cycle()
  assert.equal(read(env.dirB, 'report.md'), 'local lower')

  // The peer now offers only the differently-cased name.
  fs.rmSync(path.join(env.dirB, 'report.md'))
  write(env.dirB, 'Report.md', 'remote upper')
  const before = fs.statSync(path.join(env.dirA, 'report.md'))

  await env.engineA.cycle()

  assert.deepEqual(fs.readdirSync(env.dirA).filter((name) => !name.startsWith('.')), ['report.md'])
  assert.equal(read(env.dirA, 'report.md'), 'local lower', 'local file untouched')
  assert.equal(fs.statSync(path.join(env.dirA, 'report.md')).mtimeMs, before.mtimeMs, 'no rewrite happened')
  assert.deepEqual(fs.readdirSync(env.dirB).filter((name) => !name.startsWith('.')), ['Report.md'])
  assert.equal(read(env.dirB, 'Report.md'), 'remote upper', 'remote file untouched')

  const status = env.engineA.status()
  const blocked = status.recentConflicts.filter((entry) => entry.status === 'blocked' && entry.rel === 'Report.md')
  assert.equal(blocked.length, 1)
  assert.equal(blocked[0].shareId, env.shareId)
  assert.equal(blocked[0].peerId, 'B')
  assert.match(blocked[0].reason, /collision/)
  const peer = status.shares[0].peers.find((entry) => entry.peerId === 'B')
  assert.ok(peer.failed >= 1)
  assert.ok(peer.blocked >= 1)
  const ledger = ledgerOf(env)
  assert.ok(ledger.some((entry) => entry.status === 'blocked' && entry.rel === 'Report.md' && entry.shareId === env.shareId && entry.peerId === 'B' && entry.reason))
  assert.equal(env.engineA.queue.all().length, 0, 'blocked paths are not queued for retry')

  const index = indexOfA(env)
  assert.equal(index.baselines.B.Report || index.baselines.B['Report.md'], undefined, 'no baseline for the blocked remote path')
  assert.equal(index.baselines.B['report.md']?.hash, hashBuffer(Buffer.from('local lower')), 'existing baseline kept')
})

test('reserved and trailing-dot names are blocked while safe files still sync', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-unsafe-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'share')
  fs.mkdirSync(root, { recursive: true })
  write(root, 'normal.txt', 'local normal')
  const store = createMetastore(path.join(base, 'store'))
  const device = ensureDeviceId(store)
  const shareId = 'unsafe-share'
  store.writeShares({ version: 1, shares: [{ shareId, title: 'x', rootPath: root, mode: 'send-receive', syncEnabled: true, rules: {} }] })
  store.writePeers({ version: 1, peers: [{ peerId: 'R', kind: 'stub', label: 'R', enabled: true }] })

  const remoteContent = new Map([
    ['CON.txt', Buffer.from('reserved content')],
    ['bad. ', Buffer.from('trailing dot space')],
    ['good/new.txt', Buffer.from('safe remote')],
  ])
  const remoteMap = new Map([...remoteContent].map(([rel, buffer]) => [rel, { hash: hashBuffer(buffer), size: buffer.length, mtime: 1000 }]))
  const writes = []
  const stub = {
    id: 'R',
    kind: 'stub',
    label: 'R',
    async list() {
      const map = new Map(remoteMap)
      map.complete = true
      return map
    },
    async readFile(rel) {
      return Buffer.from(remoteContent.get(rel) ?? '')
    },
    async readFileStream(rel) {
      return Readable.from([Buffer.from(remoteContent.get(rel) ?? '')])
    },
    async writeFile(rel) {
      writes.push(rel)
    },
    async writeFileStream(rel, readable) {
      for await (const _chunk of readable) { /* drain */ }
      writes.push(rel)
    },
    async deleteFile(rel) {
      writes.push(`delete:${rel}`)
    },
    remember() {},
  }
  const engine = createEngine({
    store,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    deviceId: device.deviceId,
    endpoints: { stub: () => stub },
    logger: quiet,
  })
  await engine.cycle()

  assert.equal(read(root, 'good/new.txt'), 'safe remote')
  assert.equal(exists(root, 'normal.txt'), true)
  assert.deepEqual(fs.readdirSync(root).filter((name) => !name.startsWith('.')).sort(), ['good', 'normal.txt'])
  assert.deepEqual(writes, ['normal.txt'], 'normal file still pushes; nothing unsafe is written')

  const status = engine.status()
  const blocked = status.recentConflicts.filter((entry) => entry.status === 'blocked')
  assert.deepEqual(blocked.map((entry) => entry.rel).sort(), ['CON.txt', 'bad. '])
  for (const entry of blocked) {
    assert.equal(entry.shareId, shareId)
    assert.equal(entry.peerId, 'R')
    assert.equal(typeof entry.reason, 'string')
    assert.ok(entry.reason.length > 0)
  }
  const peer = status.shares[0].peers.find((entry) => entry.peerId === 'R')
  assert.equal(peer.failed, 2)
  assert.equal(peer.blocked, 2)
  assert.equal(peer.applied, 2)
  const ledger = fs.readFileSync(path.join(store.root, 'conflicts.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.equal(ledger.filter((entry) => entry.status === 'blocked').length, 2)
})

// ------------------------------------------------------- bulk delete guard

test('deleting 21 files remotely pauses, dismiss clears the prompt, accept deletes on the next pass', async (t) => {
  const env = setup(t)
  for (let index = 0; index < 21; index += 1) write(env.dirA, `f${index}.txt`, `content ${index}`)
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirB, `f${index}.txt`), true)

  for (let index = 0; index < 21; index += 1) fs.rmSync(path.join(env.dirB, `f${index}.txt`))
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirA, `f${index}.txt`), true, 'paused delete leaves the file')

  let status = env.engineA.status()
  let peer = status.shares[0].peers.find((entry) => entry.peerId === 'B')
  assert.equal(peer.pausedDeletes?.count, 21)
  assert.match(peer.pausedDeletes?.reason ?? '', /bulk delete/)
  assert.equal(status.pendingBulkDeletes.length, 1)
  const pending = status.pendingBulkDeletes[0]
  assert.equal(pending.shareId, env.shareId)
  assert.equal(pending.peerId, 'B')
  assert.equal(pending.count, 21)
  assert.ok(pending.at > 0)
  assert.equal(typeof pending.reason, 'string')
  assert.equal(Object.keys(indexOfA(env).baselines.B).length, 21, 'baseline retained for paused deletes')

  const dismissed = env.engineA.dismissBulkDelete({ shareId: env.shareId, peerId: 'B' })
  assert.equal(dismissed.ok, true)
  assert.equal(env.engineA.status().pendingBulkDeletes.length, 0)
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirA, `f${index}.txt`), true, 'no confirmation, no deletion')
  assert.equal(env.engineA.status().pendingBulkDeletes.length, 1, 'the prompt returns on the next blocked pass')

  const accepted = env.engineA.acceptBulkDelete({ shareId: env.shareId, peerId: 'B' })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.count, 21)
  assert.equal(env.engineA.status().pendingBulkDeletes.length, 0)
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirA, `f${index}.txt`), false, 'accepted deletes execute')
  status = env.engineA.status()
  peer = status.shares[0].peers.find((entry) => entry.peerId === 'B')
  assert.equal(peer.pausedDeletes, null)
  assert.equal(status.pendingBulkDeletes.length, 0)
  assert.equal(env.engineA.state.acceptedBulkDeletes.size, 0, 'confirmation is consumed once')
})

test('an empty remote listing with a prior baseline pauses even a small delete set', async (t) => {
  const env = setup(t)
  for (const name of ['a.txt', 'b.txt', 'c.txt']) write(env.dirA, name, `content of ${name}`)
  await env.engineA.cycle()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) fs.rmSync(path.join(env.dirB, name))

  await env.engineA.cycle()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) assert.equal(exists(env.dirA, name), true)
  const status = env.engineA.status()
  assert.equal(status.pendingBulkDeletes.length, 1)
  assert.equal(status.pendingBulkDeletes[0].count, 3)
  assert.match(status.pendingBulkDeletes[0].reason, /remote listing is empty/)

  env.engineA.acceptBulkDelete({ shareId: env.shareId, peerId: 'B' })
  await env.engineA.cycle()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) assert.equal(exists(env.dirA, name), false)
})

test('a small remote delete proceeds normally', async (t) => {
  const env = setup(t)
  for (const name of ['a.txt', 'b.txt', 'c.txt']) write(env.dirA, name, `content of ${name}`)
  await env.engineA.cycle()
  fs.rmSync(path.join(env.dirB, 'a.txt'))

  await env.engineA.cycle()
  assert.equal(exists(env.dirA, 'a.txt'), false)
  assert.equal(exists(env.dirA, 'b.txt'), true)
  assert.equal(exists(env.dirA, 'c.txt'), true)
  const status = env.engineA.status()
  assert.equal(status.pendingBulkDeletes.length, 0)
  const peer = status.shares[0].peers.find((entry) => entry.peerId === 'B')
  assert.equal(peer.pausedDeletes, null)
  assert.equal(peer.applied, 1)
})

test('deleting 21 files locally pauses the push-delete to the peer', async (t) => {
  const env = setup(t)
  for (let index = 0; index < 21; index += 1) write(env.dirA, `g${index}.txt`, `content ${index}`)
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) fs.rmSync(path.join(env.dirA, `g${index}.txt`))

  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirB, `g${index}.txt`), true, 'remote kept until confirmed')
  const status = env.engineA.status()
  assert.equal(status.pendingBulkDeletes.length, 1)
  assert.equal(status.pendingBulkDeletes[0].count, 21)
  assert.equal(status.shares[0].peers.find((entry) => entry.peerId === 'B').pausedDeletes?.count, 21)

  env.engineA.acceptBulkDelete({ shareId: env.shareId, peerId: 'B' })
  await env.engineA.cycle()
  for (let index = 0; index < 21; index += 1) assert.equal(exists(env.dirB, `g${index}.txt`), false)
})

// -------------------------------------------------------- streaming hydrate

test('hydrate prefers readFileStream and never calls the buffered readFile', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-hydrate-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'share')
  fs.mkdirSync(root, { recursive: true })
  const store = createMetastore(path.join(base, 'store'))
  const device = ensureDeviceId(store)
  const shareId = 'hydrate-share'
  store.writeShares({ version: 1, shares: [{ shareId, title: 'x', rootPath: root, mode: 'send-receive', syncEnabled: true, rules: {} }] })
  store.writePeers({ version: 1, peers: [{ peerId: 'R', kind: 'stub', label: 'R', enabled: true }] })

  const content = Buffer.alloc(2 * 1024 * 1024 + 17, 0x7c)
  let streamCalls = 0
  let bufferedCalls = 0
  const remembered = []
  const stub = {
    id: 'R',
    kind: 'stub',
    label: 'R',
    async list() {
      const map = new Map([['unknown.bin', { hash: null, size: content.length, mtime: 1234 }]])
      map.complete = true
      return map
    },
    async readFile() {
      bufferedCalls += 1
      throw new Error('readFile must not be used when a stream is available')
    },
    async readFileStream() {
      streamCalls += 1
      return Readable.from([content.subarray(0, 700_000), content.subarray(700_000)])
    },
    remember(rel, entry) {
      remembered.push({ rel, ...entry })
    },
    async writeFileStream() {},
  }
  const engine = createEngine({
    store,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    deviceId: device.deviceId,
    endpoints: { stub: () => stub },
    logger: quiet,
  })
  await engine.cycle()

  assert.equal(bufferedCalls, 0)
  assert.ok(streamCalls >= 2, 'once to hydrate, once to pull')
  assert.equal(fs.readFileSync(path.join(root, 'unknown.bin')).equals(content), true)
  assert.equal(remembered[0]?.rel, 'unknown.bin')
  assert.equal(remembered[0]?.hash, hashBuffer(content))
  assert.equal(remembered[0]?.size, content.length)
})
