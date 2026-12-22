import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createEngine, ensureDeviceId } from '../src/engine.js'
import { localPathEndpoint } from '../src/endpoints/local-path.js'
import { createMetastore } from '../src/metastore.js'

/**
 * A two-directory round trip in one process: A and B each own a share root and
 * treat the other's directory as a local-path endpoint. That is exactly the
 * WSL/mounted-drive shape, and it exercises scanning, planning, transfer,
 * conflicts and tombstones without opening a socket.
 */
function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-e2e-'))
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
  storeA.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirA, mode: 'send-receive', syncEnabled: true, rules: {} }] })
  storeB.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirB, mode: 'send-receive', syncEnabled: true, rules: {} }] })

  storeA.writePeers({ version: 1, peers: [{ peerId: 'B', kind: 'local-path', label: 'B', root: dirB, enabled: true }] })
  storeB.writePeers({ version: 1, peers: [{ peerId: 'A', kind: 'local-path', label: 'A', root: dirA, enabled: true }] })

  const config = { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 }

  const engineA = createEngine({
    store: storeA,
    config,
    deviceId: idA.deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  const engineB = createEngine({
    store: storeB,
    config,
    deviceId: idB.deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })

  return { base, dirA, dirB, engineA, engineB, shareId, storeA, storeB }
}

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

test('a new file on A reaches B on the next cycle', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'hello.txt', 'from A')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirB, 'hello.txt'), 'from A')

  // And the reverse direction is equally clean.
  write(dirB, 'reply.txt', 'from B')
  await engineB.cycle()
  await engineA.cycle()
  assert.equal(read(dirA, 'reply.txt'), 'from B')
})

test('an edit travels and does not bounce back forever', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'doc.md', 'v1')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirB, 'doc.md'), 'v1')

  write(dirA, 'doc.md', 'v2')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirB, 'doc.md'), 'v2')

  // A third and fourth pass must change nothing in either direction.
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirA, 'doc.md'), 'v2')
  assert.equal(read(dirB, 'doc.md'), 'v2')
  assert.equal(engineA.status().conflicts.length, 0)
})

test('deleting on one side removes it on the other', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'temp.txt', 'x')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(exists(dirB, 'temp.txt'), true)

  fs.rmSync(path.join(dirA, 'temp.txt'))
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(exists(dirB, 'temp.txt'), false, 'the delete propagated')
  assert.equal(exists(dirA, 'temp.txt'), false, 'and did not come back')
})

test('nested directories sync at any depth', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'a/b/c/d/deep.txt', 'deep content')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirB, 'a/b/c/d/deep.txt'), 'deep content')
})

test('excluded trees never travel', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'keep.txt', 'keep')
  write(dirA, '.git/config', 'git')
  write(dirA, 'node_modules/x/index.js', 'dep')
  write(dirA, '.env', 'SECRET=1')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(exists(dirB, 'keep.txt'), true)
  assert.equal(exists(dirB, '.git/config'), false)
  assert.equal(exists(dirB, 'node_modules/x/index.js'), false)
  assert.equal(exists(dirB, '.env'), false)
})

test('both sides editing the same file keeps both copies', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'conflict.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(read(dirB, 'conflict.txt'), 'base')

  write(dirA, 'conflict.txt', 'A version')
  write(dirB, 'conflict.txt', 'B version')
  await engineA.cycle()
  await engineB.cycle()
  await engineA.cycle()

  const aFiles = fs.readdirSync(dirA)
  const conflictCopies = aFiles.filter((name) => name.startsWith('conflict (conflict-'))
  assert.ok(conflictCopies.length >= 1, `a conflict copy exists: ${aFiles.join(', ')}`)
  assert.equal(read(dirA, 'conflict.txt'), 'A version', 'local keeps its own path')
  const status = engineA.status()
  const recorded = status.conflicts.length + status.recentConflicts.length
  assert.ok(recorded >= 1, 'the inbox records the conflict')
})

test('keep-both settles the baseline without growing copies over repeated cycles', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'stable.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  write(dirA, 'stable.txt', 'A version')
  write(dirB, 'stable.txt', 'B version')
  await engineA.cycle()

  assert.equal(read(dirA, 'stable.txt'), 'A version')
  assert.equal(read(dirB, 'stable.txt'), 'A version', 'the local winner is pushed to the peer')
  const copies = () => fs.readdirSync(dirA).filter((name) => name.startsWith('stable (conflict-'))
  assert.equal(copies().length, 1)
  assert.equal(read(dirA, copies()[0]), 'B version')
  const firstMtime = fs.statSync(path.join(dirA, copies()[0])).mtimeMs

  await engineA.cycle()
  await engineB.cycle()
  await engineA.cycle()

  assert.equal(copies().length, 1, 'later passes reuse the same conflict copy')
  assert.equal(fs.statSync(path.join(dirA, copies()[0])).mtimeMs, firstMtime, 'an identical copy is not rewritten')
  assert.equal(read(dirA, 'stable.txt'), 'A version')
  assert.equal(read(dirB, 'stable.txt'), 'A version')
  assert.equal(engineA.status().conflicts.length, 0)
  assert.equal(engineA.status().recentConflicts.length, 1)
})

test('ask policy parks the pair instead of deciding', async (t) => {
  const { dirA, dirB, engineA, engineB, storeA } = setup(t)
  write(dirA, 'park.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  write(dirA, 'park.txt', 'A')
  write(dirB, 'park.txt', 'B')
  const engineAAsk = createEngine({
    store: storeA,
    config: { enabled: true, conflictPolicy: 'ask', maxFileSizeMiB: 512 },
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  await engineAAsk.cycle()
  const pending = engineAAsk.status().conflicts
  assert.equal(pending.length, 1)
  assert.equal(pending[0].rel, 'park.txt')
  const before = fs.readdirSync(dirA).sort()
  await engineAAsk.cycle()
  assert.deepEqual(fs.readdirSync(dirA).sort(), before, 'a pending conflict stays untouched')
  assert.equal(engineAAsk.status().conflicts.length, 1, 'refreshing the same conflict does not duplicate it')
})

test('resolveConflict(local) pushes the decision and stays resolved after restart', async (t) => {
  const { dirA, dirB, engineA, engineB, storeA } = setup(t)
  write(dirA, 'decision.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  write(dirA, 'decision.txt', 'A decision')
  write(dirB, 'decision.txt', 'B decision')
  const config = { enabled: true, conflictPolicy: 'ask', maxFileSizeMiB: 512 }
  const endpoints = { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) }
  const asking = createEngine({
    store: storeA,
    config,
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints,
    logger: { info() {}, warn() {} },
  })
  await asking.cycle()
  await asking.cycle()
  assert.equal(asking.status().conflicts.length, 1)

  const resolved = await asking.resolveConflict({ shareId: 'share-1', peerId: 'B', rel: 'decision.txt', decision: 'local' })
  assert.equal(resolved.ok, true)
  assert.equal(read(dirA, 'decision.txt'), 'A decision')
  assert.equal(read(dirB, 'decision.txt'), 'A decision')
  assert.equal(asking.status().conflicts.length, 0)
  assert.equal(asking.status().recentConflicts.length, 1, 'resolution replaces rather than duplicates the pending entry')

  const restarted = createEngine({
    store: storeA,
    config,
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints,
    logger: { info() {}, warn() {} },
  })
  assert.equal(restarted.status().conflicts.length, 0, 'a resolved conflict does not revive on restart')
  assert.equal(restarted.status().recentConflicts.length, 1)
  await restarted.cycle()
  await restarted.cycle()

  assert.equal(read(dirA, 'decision.txt'), 'A decision', 'the remote cannot overturn the decision next round')
  assert.equal(read(dirB, 'decision.txt'), 'A decision')
  assert.equal(fs.readdirSync(dirA).filter((name) => name.startsWith('decision (conflict-')).length, 1)
  assert.equal(restarted.status().conflicts.length, 0)
  assert.equal(restarted.status().recentConflicts.length, 1)
})

test('latest-mtime policy takes the newer copy and preserves the other', async (t) => {
  const { dirA, dirB, engineA, engineB, storeA } = setup(t)
  write(dirA, 'race.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  write(dirA, 'race.txt', 'older A')
  const older = new Date(Date.now() - 60_000)
  fs.utimesSync(path.join(dirA, 'race.txt'), older, older)
  write(dirB, 'race.txt', 'newer B')

  const engine = createEngine({
    store: storeA,
    config: { enabled: true, conflictPolicy: 'latest-mtime', maxFileSizeMiB: 512 },
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  await engine.cycle()
  assert.equal(read(dirA, 'race.txt'), 'newer B', 'the newer side wins the name')
  const preserved = fs.readdirSync(dirA).filter((name) => name.startsWith('race (conflict-'))
  assert.equal(preserved.length, 1, 'the losing copy is preserved')
  assert.equal(read(dirA, preserved[0]), 'older A')
})

test('a delete racing an edit restores the file instead of losing it', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'zombie.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  fs.rmSync(path.join(dirA, 'zombie.txt'))
  write(dirB, 'zombie.txt', 'edited on B')
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(exists(dirA, 'zombie.txt'), true, 'the edit wins over the delete')
  assert.equal(read(dirA, 'zombie.txt'), 'edited on B')
})

test('send-only and receive-only gate the direction', async (t) => {
  const { dirA, dirB, storeA, storeB, shareId } = setup(t)
  storeA.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirA, mode: 'send-only', syncEnabled: true, rules: {} }] })
  storeB.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirB, mode: 'receive-only', syncEnabled: true, rules: {} }] })

  const engineA = createEngine({
    store: storeA,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512, shareIds: [shareId] },
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  write(dirA, 'outbound.txt', 'send me')
  await engineA.cycle()
  assert.equal(read(dirB, 'outbound.txt'), 'send me')

  // A receive-only share must not push anything outward.
  const engineB = createEngine({
    store: storeB,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    deviceId: ensureDeviceId(storeB).deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  write(dirB, 'should-stay.txt', 'local only')
  await engineB.cycle()
  assert.equal(exists(dirA, 'should-stay.txt'), false)
})

test('receive-only preserves a local conflict winner without pushing or pulling it back', async (t) => {
  const { dirA, dirB, engineA, engineB, storeA, shareId } = setup(t)
  write(dirA, 'inbound.txt', 'base')
  await engineA.cycle()
  await engineB.cycle()

  storeA.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirA, mode: 'receive-only', syncEnabled: true, rules: {} }] })
  write(dirA, 'inbound.txt', 'local winner')
  write(dirB, 'inbound.txt', 'remote loser')
  await engineA.cycle()

  assert.equal(read(dirA, 'inbound.txt'), 'local winner')
  assert.equal(read(dirB, 'inbound.txt'), 'remote loser', 'receive-only never pushes')
  const copies = () => fs.readdirSync(dirA).filter((name) => name.startsWith('inbound (conflict-'))
  assert.equal(copies().length, 1)
  assert.equal(read(dirA, copies()[0]), 'remote loser')

  await engineA.cycle()
  await engineA.cycle()
  assert.equal(read(dirA, 'inbound.txt'), 'local winner', 'the settled remote version is not pulled next round')
  assert.equal(copies().length, 1)
  assert.equal(engineA.status().recentConflicts.length, 1)
})

test('a failed local delete is counted and retried instead of recorded as applied', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  write(dirA, 'locked.txt', 'keep until delete succeeds')
  await engineA.cycle()
  await engineB.cycle()

  fs.rmSync(path.join(dirB, 'locked.txt'))
  const target = path.join(dirA, 'locked.txt')
  const originalRm = fs.rmSync
  fs.rmSync = function (candidate, ...args) {
    if (path.resolve(candidate) === path.resolve(target)) throw new Error('simulated locked file')
    return originalRm.call(fs, candidate, ...args)
  }
  try {
    // B propagates its deletion to A in this same pass, so the lock must be in
    // place before B's cycle, not after it.
    await engineB.cycle()
  } finally {
    fs.rmSync = originalRm
  }

  const peer = engineB.status().shares[0].peers.find((entry) => entry.peerId === 'A')
  assert.equal(peer.failed, 1)
  assert.match(peer.error, /simulated locked file/)
  assert.equal(read(dirA, 'locked.txt'), 'keep until delete succeeds')

  engineB.queue.wake('A')
  await engineB.cycle()
  assert.equal(exists(dirA, 'locked.txt'), false, 'the next pass retries the delete')
})

test('a disabled share is skipped entirely', async (t) => {
  const { dirA, dirB, storeA, shareId } = setup(t)
  storeA.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirA, mode: 'send-receive', syncEnabled: false, rules: {} }] })
  const engine = createEngine({
    store: storeA,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints: { 'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }) },
    logger: { info() {}, warn() {} },
  })
  write(dirA, 'paused.txt', 'x')
  await engine.cycle()
  assert.equal(exists(dirB, 'paused.txt'), false)
})

test('a missing share root is reported, not thrown', async (t) => {
  const { engineA, dirA } = setup(t)
  fs.rmSync(dirA, { recursive: true, force: true })
  await engineA.cycle()
  const status = engineA.status()
  assert.equal(status.shares.length, 1)
  assert.match(status.shares[0].lastError, /missing/)
})

test('a large file crosses in chunks and keeps its bytes', async (t) => {
  const { dirA, dirB, engineA, engineB } = setup(t)
  const payload = Buffer.alloc(1024 * 1024 * 2 + 4321, 0xab)
  fs.writeFileSync(path.join(dirA, 'big.bin'), payload)
  await engineA.cycle()
  await engineB.cycle()
  assert.equal(fs.readFileSync(path.join(dirB, 'big.bin')).equals(payload), true)
})

test('a failed operation queues with backoff and settles when the peer recovers', async (t) => {
  const { dirA, dirB, storeA, storeB, shareId } = setup(t)
  let online = false
  const real = localPathEndpoint({ id: 'B', label: 'B', root: dirB })
  const flaky = {
    list: () => real.list(),
    readFile: (rel) => real.readFile(rel),
    readFileStream: (rel) => real.readFileStream(rel),
    writeFile: (rel, buffer, meta) => real.writeFile(rel, buffer, meta),
    writeFileStream: async (rel, readable, meta) => {
      if (!online) throw new Error('simulated peer offline')
      return real.writeFileStream(rel, readable, meta)
    },
    deleteFile: (rel) => real.deleteFile(rel),
    remember: (rel, entry) => real.remember(rel, entry),
  }
  const engine = createEngine({
    store: storeA,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    deviceId: ensureDeviceId(storeA).deviceId,
    endpoints: { 'local-path': () => flaky },
    logger: { info() {}, warn() {} },
  })

  write(dirA, 'queued.txt', 'deliver after reconnect')
  await engine.cycle()
  assert.equal(engine.status().queueDepth, 1)
  const first = engine.queue.all()[0]
  assert.equal(first.attempts, 1)
  assert.ok(first.notBefore > Date.now())

  await engine.cycle()
  assert.equal(engine.queue.all()[0].attempts, 1, 'backoff suppresses an immediate retry')

  online = true
  engine.queue.wake('B')
  await engine.cycle()
  assert.equal(engine.status().queueDepth, 0)
  assert.equal(read(dirB, 'queued.txt'), 'deliver after reconnect')
  assert.equal(storeB.readPeers().peers.length, 1, 'the peer fixture is unchanged')
})

test('device identity is stable across calls', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-dev-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = createMetastore(dir)
  const first = ensureDeviceId(store)
  const second = ensureDeviceId(store)
  assert.equal(first.deviceId, second.deviceId)
  assert.match(first.deviceId, /^[0-9a-f-]{36}$/)
})
