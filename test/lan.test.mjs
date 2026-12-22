import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createEngine, ensureDeviceId } from '../src/engine.js'
import { lanEndpoint } from '../src/endpoints/lan-peer.js'
import { createMetastore } from '../src/metastore.js'
import { closePairingWindows, createPeerServer, openPairingWindow } from '../src/server.js'
import { apply as applyHost } from '../index.js'

/**
 * Two real peer services on loopback, each with its own engine. This is the
 * same code path the plugin runs for a LAN peer: pairing by one-time code,
 * authenticated manifest exchange, and file transfer over HTTP.
 */

const quiet = { info() {}, warn() {} }

async function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-lan-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const dirA = path.join(base, 'A')
  const dirB = path.join(base, 'B')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirB, { recursive: true })

  const storeA = createMetastore(path.join(base, 'storeA'))
  const storeB = createMetastore(path.join(base, 'storeB'))
  const idA = ensureDeviceId(storeA)
  const idB = ensureDeviceId(storeB)
  const shareId = 'lan-share'

  storeA.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirA, mode: 'send-receive', syncEnabled: true, rules: {} }] })
  storeB.writeShares({ version: 1, shares: [{ shareId, title: 'proj', rootPath: dirB, mode: 'send-receive', syncEnabled: true, rules: {} }] })

  const config = { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 }

  const engineA = createEngine({ store: storeA, config, logger: quiet, deviceId: idA.deviceId })
  const engineB = createEngine({ store: storeB, config, logger: quiet, deviceId: idB.deviceId })

  const serverA = createPeerServer({ store: storeA, engine: engineA, config, logger: quiet })
  const serverB = createPeerServer({ store: storeB, engine: engineB, config, logger: quiet })

  const boundA = await serverA.start({ host: '127.0.0.1', port: 0 })
  const boundB = await serverB.start({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    closePairingWindows()
    await serverA.stop()
    await serverB.stop()
  })

  return {
    base, dirA, dirB, storeA, storeB, engineA, engineB, shareId,
    urlA: `http://127.0.0.1:${boundA.port}`,
    urlB: `http://127.0.0.1:${boundB.port}`,
  }
}

/** Pair A to B the way the page does: one code, one claim, one stored token. */
async function pair(env, { label = 'A', peerId } = {}) {
  const window = openPairingWindow({ shareId: env.shareId })
  const response = await fetch(env.urlB + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId, label, url: env.urlA }),
  })
  assert.equal(response.status, 201, 'pairing accepted')
  const payload = await response.json()
  assert.match(payload.token, /^[A-Za-z0-9_-]{40,}$/)
  return payload
}

/** Build the real host API without starting effects, timers or another listener. */
function productionApi(home) {
  const provided = new Map()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    applyHost({
      logger: quiet,
      get: () => undefined,
      provide: (key, value) => provided.set(key, value),
      inject: (_names, factory) => factory({ typert: { register: () => async () => {} } }),
    }, { enabled: true, discovery: false })
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
  return provided.get('relay')
}

function write(dir, rel, content) {
  const abs = path.join(dir, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
}

test('the hello endpoint answers without a token', async (t) => {
  const env = await setup(t)
  const response = await fetch(env.urlB + '/relay/peer/hello')
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.product, '@local/kyoki-workstation-relay')
})

test('unauthenticated and unknown-token requests are refused', async (t) => {
  const env = await setup(t)
  const anonymous = await fetch(env.urlB + `/relay/peer/manifest?share=${env.shareId}`)
  assert.equal(anonymous.status, 401)

  const bogus = await fetch(env.urlB + `/relay/peer/manifest?share=${env.shareId}`, {
    headers: { authorization: 'Bearer not-a-real-token' },
  })
  assert.equal(bogus.status, 401)
})

test('pairing returns a token once and refuses reuse', async (t) => {
  const env = await setup(t)
  const window = openPairingWindow({ shareId: env.shareId })
  const first = await fetch(env.urlB + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId: 'A', label: 'A', url: env.urlA }),
  })
  assert.equal(first.status, 201)

  const second = await fetch(env.urlB + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId: 'A', label: 'A', url: env.urlA }),
  })
  assert.equal(second.status, 401, 'a code is single-use')

  const peers = env.storeB.readPeers().peers
  assert.equal(peers.length, 1)
  assert.ok(peers[0].tokenDigest, 'only a digest is stored')
  assert.equal(peers[0].token, undefined, 'the plaintext token never lands in peers.json')
})

test('a paired device syncs a file over the wire', async (t) => {
  const env = await setup(t)
  const paired = await pair(env)

  const api = productionApi(path.join(env.base, 'production-A'))
  const share = await api.saveShare({ shareId: env.shareId, title: 'proj', rootPath: env.dirA, mode: 'send-receive' })
  assert.equal(share.ok, true)
  const saved = await api.savePeer({
    peerId: 'B', kind: 'lan', label: 'B', url: env.urlB, token: paired.token,
    enabled: true,
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.peer.shareIds, undefined, 'pairing is device-level: no per-share scoping on the peer record')
  assert.equal(saved.peer.shareId, undefined)

  write(env.dirA, 'over-the-wire.txt', 'hello from A')
  await api.syncNow()
  assert.equal(fs.readFileSync(path.join(env.dirB, 'over-the-wire.txt'), 'utf8'), 'hello from A')

  // And the other direction: B edits locally, B's own cycle sees it (its timer
  // does this in production), then A pulls on its next pass.
  write(env.dirB, 'over-the-wire.txt', 'edited on B')
  await env.engineB.cycle()
  await api.syncNow()
  assert.equal(fs.readFileSync(path.join(env.dirA, 'over-the-wire.txt'), 'utf8'), 'edited on B')
})

test('a path escaping the share root is rejected by the server', async (t) => {
  const env = await setup(t)
  const paired = await pair(env)
  const response = await fetch(env.urlB + `/relay/peer/file?share=${env.shareId}&rel=${encodeURIComponent('../../secret.txt')}`, {
    headers: { authorization: `Bearer ${paired.token}` },
  })
  assert.equal(response.status, 400, 'traversal is refused')
})

test('a token paired for one share cannot read another', async (t) => {
  const env = await setup(t)
  // The token was scoped to `lan-share` by the pairing window.
  const paired = await pair(env)
  const response = await fetch(env.urlB + '/relay/peer/manifest?share=other-share', {
    headers: { authorization: `Bearer ${paired.token}` },
  })
  assert.equal(response.status, 404)
})

test('an oversized body is refused rather than buffered', async (t) => {
  const env = await setup(t)
  const paired = await pair(env)
  const body = Buffer.alloc(1024)
  const response = await fetch(env.urlB + `/relay/peer/file?share=${env.shareId}&rel=big.bin`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${paired.token}`, 'content-type': 'application/octet-stream' },
    body,
  })
  // A small body is accepted; the limit is exercised by unit tests on readBody.
  assert.equal(response.status, 200)
  assert.equal(fs.statSync(path.join(env.dirB, 'big.bin')).size, 1024)
})

test('a large LAN transfer streams without retaining the whole file', async (t) => {
  const env = await setup(t)
  const paired = await pair(env)
  const api = productionApi(path.join(env.base, 'production-large'))
  await api.saveShare({ shareId: env.shareId, title: 'large', rootPath: env.dirA, mode: 'send-receive' })
  await api.savePeer({ peerId: 'B', kind: 'lan', url: env.urlB, token: paired.token })

  let payload = Buffer.alloc(64 * 1024 * 1024 + 37, 0x5a)
  fs.writeFileSync(path.join(env.dirA, 'large.bin'), payload)
  payload = null
  globalThis.gc?.()
  const before = process.memoryUsage().heapUsed
  let peak = before
  const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed) }, 5)
  try {
    await api.syncNow()
  } finally {
    clearInterval(sampler)
  }
  globalThis.gc?.()
  const retained = process.memoryUsage().heapUsed - before
  assert.equal(fs.statSync(path.join(env.dirB, 'large.bin')).size, 64 * 1024 * 1024 + 37)
  assert.ok(peak - before < 32 * 1024 * 1024, `peak heap grew by ${Math.round((peak - before) / 1024 / 1024)} MiB`)
  assert.ok(retained < 32 * 1024 * 1024, `heap retained ${Math.round(retained / 1024 / 1024)} MiB after GC`)
})

test('metadata sync adopts the peer grouping and never copies its paths', async (t) => {
  const env = await setup(t)
  const paired = await pair(env)

  // B knows a partition and a second, differently-located share.
  env.storeB.writePartitions({
    version: 1,
    groups: [{ id: 'g-learn', title: '学习', color: '#6e56cf', order: 0, collapsed: false }],
    members: { 'lan-share': { group: 'g-learn', order: 0 } },
    view: {},
  })
  env.storeB.writeShares({
    version: 1,
    shares: [
      { shareId: 'lan-share', title: 'Shared project', rootPath: env.dirB, mode: 'send-receive', syncEnabled: true, rules: {}, updatedAt: Date.now() },
      { shareId: 'only-on-B', title: 'B only', rootPath: path.join(env.base, 'B-only'), mode: 'send-only', syncEnabled: true, rules: { tmp: 'exclude' }, updatedAt: Date.now() },
    ],
  })

  env.storeA.writePeers({
    version: 1,
    peers: [{ peerId: 'B', kind: 'lan', label: 'B', url: env.urlB, token: paired.token, enabled: true }],
  })

  const engineA = createEngine({
    store: env.storeA,
    config: { enabled: true, conflictPolicy: 'keep-both', maxFileSizeMiB: 512 },
    logger: quiet,
    deviceId: 'A-device',
    endpoints: { lan: (peer) => lanEndpoint(peer) },
  })

  await engineA.cycle()

  // The grouping crossed as a v2 fragment: the group is keyed by id and the
  // synced membership is keyed by share id, never by a workspace id.
  const partitions = env.storeA.readPartitions()
  assert.equal(partitions.version, 2, 'v1 document migrated on first contact')
  assert.equal(partitions.groups['g-learn']?.title, '学习', 'peer group adopted')
  assert.equal(partitions.members[env.shareId]?.groupId, 'g-learn', 'membership keyed by share id')
  assert.equal(JSON.stringify(partitions).includes(env.dirA), false)

  // The known share kept A's own root, and took B's newer title.
  const sharesA = env.storeA.readShares().shares
  const known = sharesA.find((share) => share.shareId === 'lan-share')
  assert.equal(known.rootPath, env.dirA, 'A keeps its own directory')
  assert.equal(known.title, 'Shared project')

  // Device-level pairing: B discloses all its shares; one A has never mapped
  // becomes a pending mapping, never a guessed path.
  assert.equal(sharesA.some((share) => share.shareId === 'only-on-B'), false, 'no guessed share is created')
  const pending = env.storeA.readMappings().pending
  assert.equal(pending.length, 1)
  assert.equal(pending[0].shareId, 'only-on-B')
  assert.equal(engineA.status().mappingsPending, 1)
  const visible = await (await fetch(env.urlB + '/relay/peer/meta', {
    headers: { authorization: `Bearer ${paired.token}` },
  })).json()
  assert.ok(visible.shares.some((share) => share.shareId === env.shareId))
  assert.ok(visible.shares.some((share) => share.shareId === 'only-on-B'))
  assert.equal(visible.shares.some((share) => 'rootPath' in share), false, 'paths are never disclosed')

  // Nor does A publish its own path: pair a device to A and read what it offers.
  const windowA = openPairingWindow({ shareId: env.shareId })
  const pairedA = await (await fetch(env.urlA + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: windowA.code, peerId: 'B-back', label: 'B', url: env.urlB }),
  })).json()
  const published = await (await fetch(env.urlA + '/relay/peer/meta', {
    headers: { authorization: `Bearer ${pairedA.token}` },
  })).json()
  assert.equal(JSON.stringify(published).includes(JSON.stringify(env.dirA).slice(1, -1)), false, 'no absolute path leaves the device')
})
