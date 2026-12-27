import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { accountFingerprint, clearAccountCache } from '../src/account.js'
import { claimPairingCode, closePairingWindows, createPeerServer, openPairingWindow } from '../src/server.js'

function fakeContext(services = {}) {
  const provided = new Map()
  const effects = []
  const cleanups = []
  const ctx = {
    logger: { info() {}, warn() {} },
    get: (key) => services[key],
    provide: (key, value) => provided.set(key, value),
    inject: (names, factory) => factory({ typert: { register: () => async () => {} } }),
    effect: (fn) => { effects.push(fn) },
    async startEffects() {
      for (const fn of effects.splice(0)) {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
      await new Promise((resolve) => setImmediate(resolve))
    },
    async stopEffects() {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
  return { ctx, provided }
}

async function withPlugin(t, config = {}, services = {}) {
  clearAccountCache()
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-security-home-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const { ctx, provided } = fakeContext(services)
  const mod = await import('../index.js')
  mod.apply(ctx, config)
  t.after(async () => {
    await ctx.stopEffects()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    fs.rmSync(home, { recursive: true, force: true })
  })
  return { api: provided.get('relay'), ctx, home }
}

const signedInAccount = (userId = 'account-1') => ({
  getState: async () => ({ status: 'credential-stored' }),
  getPlatformSession: async () => ({ userId }),
  getProfile: async () => ({ status: 'ready', value: { id: userId, name: 'Tester', contact: '138****0000' } }),
})

const signedOutAccount = () => ({ getState: async () => ({ status: 'signed-out' }) })

async function withServer(t, config = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-security-server-'))
  const documents = {
    shares: {
      version: 1,
      shares: [
        { shareId: 'share-a', title: 'A', rootPath: path.join(base, 'a'), mode: 'send-receive', rules: {} },
        { shareId: 'share-b', title: 'B', rootPath: path.join(base, 'b'), mode: 'send-receive', rules: {} },
      ],
    },
    peers: { version: 1, peers: [] },
    partitions: { version: 1, groups: [], members: {}, view: {} },
  }
  const store = {
    root: path.join(base, 'store'),
    readShares: () => documents.shares,
    readPeers: () => documents.peers,
    writePeers: (next) => { documents.peers = next },
    readPartitions: () => documents.partitions,
  }
  const engine = {
    deviceId: 'host-device',
    async ensureScanned() {},
    async scanShare() {},
  }
  const server = createPeerServer({ store, engine, config, logger: { warn() {} } })
  const bound = await server.start({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    closePairingWindows()
    await server.stop()
    fs.rmSync(base, { recursive: true, force: true })
  })
  return {
    url: `http://127.0.0.1:${bound.port}`,
    readPeers: store.readPeers,
    writePeers: store.writePeers,
  }
}

async function pair(url, window, fingerprint) {
  const response = await fetch(url + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId: 'claimant', fingerprint }),
  })
  return { response, payload: await response.json() }
}

test('LAN listening is opt-in and defaults to loopback when enabled', async (t) => {
  const off = await withPlugin(t, { enabled: true })
  await off.ctx.startEffects()
  const offStatus = await off.api.status()
  assert.equal(offStatus.listening.listening, false)
  assert.equal(offStatus.listening.error, null)
  assert.equal(offStatus.discovering, false)

  const on = await withPlugin(t, { enabled: true, listenEnabled: true, listen: { port: 0 } })
  await on.ctx.startEffects()
  const onStatus = await on.api.status()
  assert.equal(onStatus.listening.listening, true)
  assert.equal(onStatus.listening.host, '127.0.0.1')
  assert.ok(onStatus.listening.port > 0)
})

test('turning the sync engine off stops active LAN listening and turning it back on restores it', async (t) => {
  const { api, ctx } = await withPlugin(t, { enabled: true, listenEnabled: true, listen: { port: 0 } })
  await ctx.startEffects()
  const before = await api.status()
  assert.equal(before.enabled, true)
  assert.equal(before.listening.listening, true)
  const off = await api.saveSettings({ enabled: false })
  assert.equal(off.ok, true)
  assert.equal(off.enabled, false)
  assert.equal(off.listening.listening, false)
  assert.equal(off.listening.error, 'disabled')
  assert.equal((await api.status()).listening.listening, false)
  const on = await api.saveSettings({ enabled: true })
  assert.equal(on.ok, true)
  assert.equal(on.enabled, true)
  assert.equal(on.listening.listening, true)
  assert.ok(on.listening.port > 0)
})

test('a device pair code needs no share or workspace at all', async (t) => {
  const { api } = await withPlugin(t, {})
  // No shares exist and no account service is present.
  assert.equal((await api.shares()).shares.length, 0)
  const opened = await api.pairingOpen()
  assert.equal(opened.ok, true)
  assert.ok(opened.code)
  assert.equal('shareId' in opened, false, 'no share is bound to the code')
  assert.equal(opened.sameAccountRequired, false)
  const window = claimPairingCode(opened.code)
  assert.equal(window.shareId, null)
  assert.equal(window.expectedFingerprint, null)

  // Reissuing invalidates the previous code.
  const second = await api.pairingOpen()
  assert.equal(claimPairingCode(opened.code), null)
  assert.equal(claimPairingCode(second.code) !== null, true)
  closePairingWindows()
})

test('same-account verification is optional and reflects the real login state', async (t) => {
  const signedIn = await withPlugin(t, { verifySameAccount: true }, { deepseekAccount: signedInAccount('account-1') })
  const opened = await signedIn.api.pairingOpen()
  assert.equal(opened.ok, true)
  const expected = accountFingerprint({ userId: 'account-1', code: opened.code })
  assert.equal(opened.accountFingerprint, expected)
  assert.equal(opened.account.signedIn, true)
  assert.equal(opened.account.name, 'Tester')
  assert.equal(claimPairingCode(opened.code).expectedFingerprint, expected)
  closePairingWindows()

  const signedOut = await withPlugin(t, { verifySameAccount: true }, { deepseekAccount: signedOutAccount() })
  const refused = await signedOut.api.pairingOpen()
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'same-account-unavailable')
  assert.equal(refused.canDisable, true)
  assert.match(refused.error, /尚未登录/)

  const info = await signedOut.api.accountInfo()
  assert.equal(info.available, true)
  assert.equal(info.signedIn, false)

  const missingService = await withPlugin(t, { verifySameAccount: true }, {})
  assert.equal((await missingService.api.pairingOpen()).ok, false)
})

test('claimPairing never substitutes the local fingerprint for a missing peer fingerprint', async (t) => {
  const signed = await withPlugin(t, { verifySameAccount: true, accountMismatch: 'warn' }, { deepseekAccount: signedInAccount('account-1') })
  const missingPeer = await signed.api.pairingClaim({ url: 'http://127.0.0.1:1', code: 'one-time-code' })
  assert.equal(missingPeer.ok, false)
  assert.match(missingPeer.error, /peer account fingerprint is required/)

  const signedOut = await withPlugin(t, { verifySameAccount: true, accountMismatch: 'warn' }, { deepseekAccount: signedOutAccount() })
  const refused = await signedOut.api.pairingClaim({ url: 'http://127.0.0.1:1', code: 'one-time-code', fingerprint: 'abc' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /尚未登录/)
})

test('claimPairing checks the supplied peer fingerprint locally before making a request', async (t) => {
  const { api } = await withPlugin(t, { verifySameAccount: true, accountMismatch: 'block' }, { deepseekAccount: signedInAccount('account-1') })
  const result = await api.pairingClaim({
    url: 'http://127.0.0.1:1',
    code: 'one-time-code',
    fingerprint: 'different-peer-fingerprint',
  })
  assert.equal(result.ok, false)
  assert.match(result.error, /different accounts/)
})

test('claimPairing sends its own fingerprint for server-side verification', async (t) => {
  const { api } = await withPlugin(t, { verifySameAccount: true, accountMismatch: 'block' }, { deepseekAccount: signedInAccount('account-1') })
  const env = await withServer(t, { verifySameAccount: true, accountMismatch: 'block' })
  const window = openPairingWindow({
    expectedFingerprint: (code) => accountFingerprint({ userId: 'account-1', code }),
  })
  const result = await api.pairingClaim({
    url: env.url,
    code: window.code,
    fingerprint: window.expectedFingerprint,
    label: 'paired peer',
  })
  assert.equal(result.ok, true)
  assert.equal(result.sameAccount, true)
  assert.equal(result.warning, null)
  assert.equal(result.peer.shareIds, undefined, 'peers are not bound to shares')
  assert.equal(env.readPeers().peers[0].shareIds, undefined)
})

test('a device token reaches every registered share; a bad token reaches none', async (t) => {
  const env = await withServer(t)
  const window = openPairingWindow({})
  const { response, payload } = await pair(env.url, window)
  assert.equal(response.status, 201)
  assert.equal(payload.shareId, undefined)
  const peers = env.readPeers().peers
  assert.equal(peers.length, 1)
  assert.equal(peers[0].shareIds, undefined)

  for (const share of ['share-a', 'share-b']) {
    const allowed = await fetch(`${env.url}/relay/peer/manifest?share=${share}`, { headers: { authorization: `Bearer ${payload.token}` } })
    assert.equal(allowed.status, 200, `${share} reachable by the paired device`)
  }
  const missing = await fetch(env.url + '/relay/peer/manifest?share=ghost', { headers: { authorization: `Bearer ${payload.token}` } })
  assert.equal(missing.status, 404)
  const anonymous = await fetch(env.url + '/relay/peer/manifest?share=share-a')
  assert.equal(anonymous.status, 401)
  const forged = await fetch(env.url + '/relay/peer/manifest?share=share-a', { headers: { authorization: 'Bearer not-a-token' } })
  assert.equal(forged.status, 401)
  // Session endpoints also accept any valid device token now.
  const sessions = await fetch(env.url + '/relay/peer/session/list', { headers: { authorization: `Bearer ${payload.token}` } })
  assert.equal(sessions.status, 200)
})

test('claimPairing refuses when a strict host rejects the account fingerprint', async (t) => {
  const { api } = await withPlugin(t, { verifySameAccount: false }, { deepseekAccount: signedInAccount('account-1') })
  const env = await withServer(t, { verifySameAccount: true, accountMismatch: 'warn' })
  const window = openPairingWindow({ expectedFingerprint: 'another-account' })
  const result = await api.pairingClaim({ url: env.url, code: window.code })
  assert.equal(result.ok, false)
  assert.match(result.error, /pairing refused by the peer \(HTTP 403\)/)
  assert.equal(env.readPeers().peers.length, 0)
})

test('server-side fingerprint mismatch blocks pairing without creating a peer', async (t) => {
  const env = await withServer(t, { verifySameAccount: true, accountMismatch: 'block' })
  const wrongWindow = openPairingWindow({ expectedFingerprint: 'right' })
  const wrong = await pair(env.url, wrongWindow, 'wrong')
  assert.equal(wrong.response.status, 403)
  assert.match(wrong.payload.error, /different accounts/)
  assert.equal(env.readPeers().peers.length, 0)

  const missingWindow = openPairingWindow({ expectedFingerprint: 'right' })
  const missing = await pair(env.url, missingWindow)
  assert.equal(missing.response.status, 403)
  assert.match(missing.payload.error, /did not send/)
  assert.equal(env.readPeers().peers.length, 0)

  const rightWindow = openPairingWindow({ expectedFingerprint: 'right' })
  const right = await pair(env.url, rightWindow, 'right')
  assert.equal(right.response.status, 201)
  assert.equal(right.payload.shareId, undefined)
  assert.equal(right.payload.sameAccount, true)
  assert.equal(right.payload.warning, null)
  assert.equal(env.readPeers().peers[0].shareIds, undefined)
})

test('server-side fingerprint mismatch is rejected even when legacy policy says warn', async (t) => {
  const env = await withServer(t, { verifySameAccount: true, accountMismatch: 'warn' })
  const window = openPairingWindow({ expectedFingerprint: 'right' })
  const { response, payload } = await pair(env.url, window, 'wrong')
  assert.equal(response.status, 403)
  assert.equal(payload.sameAccount, false)
  assert.match(payload.error, /different accounts/)
  assert.equal(env.readPeers().peers.length, 0)
})

test('saveSettings persists toggles and applies the same-account rule immediately', async (t) => {
  const services = { deepseekAccount: signedInAccount('account-1') }
  const { api, home } = await withPlugin(t, {}, services)
  assert.equal((await api.tree()).sameAccountRequired, false)
  const saved = await api.saveSettings({ verifySameAccount: true })
  assert.equal(saved.ok, true)
  assert.equal(saved.verifySameAccount, true)
  assert.equal(saved.account.signedIn, true)
  assert.equal((await api.tree()).sameAccountRequired, true)
  // Persisted on disk under the plugin's own storage.
  const raw = JSON.parse(fs.readFileSync(path.join(home, 'storages', 'kyoki-workstation-relay', 'settings.json'), 'utf8'))
  assert.equal(raw.verifySameAccount, true)

  // A fresh host with the same DSH_HOME keeps the setting without any profile patch.
  clearAccountCache()
  const provided = new Map()
  const mod = await import('../index.js')
  mod.apply({
    logger: { info() {}, warn() {} },
    get: (key) => services[key],
    provide: (key, value) => provided.set(key, value),
    inject: (_names, factory) => factory({ typert: { register: () => async () => {} } }),
  }, {})
  const api2 = provided.get('relay')
  assert.equal((await api2.tree()).sameAccountRequired, true)
})

test('account fingerprint can be previewed per code and enabled verification rejects unavailable identities', async (t) => {
  const signed = await withPlugin(t, { verifySameAccount: false }, { deepseekAccount: signedInAccount('account-1') })
  const opened = await signed.api.pairingOpen()
  assert.equal(opened.ok, true)
  assert.ok(opened.code)
  assert.equal(opened.accountFingerprint, null, 'basic code generation does not wait for the account probe')
  const fp = await signed.api.pairingFingerprint({ code: opened.code, preview: false })
  assert.equal(fp.ok, true)
  assert.equal(fp.accountFingerprint, accountFingerprint({ userId: 'account-1', code: opened.code }))
  assert.equal((await signed.api.pairingFingerprint({ code: 'not-active' })).code, 'pairing-expired')
  assert.equal(JSON.stringify((await signed.api.accountInfo())).includes('account-1'), false, 'account user id never crosses the public DTO')

  const out = await withPlugin(t, { verifySameAccount: false }, { deepseekAccount: signedOutAccount() })
  const rejected = await out.api.saveSettings({ verifySameAccount: true })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.code, 'same-account-unavailable')
  assert.equal((await out.api.tree()).sameAccountRequired, false, 'rejected toggle does not persist')
  const preview = await out.api.pairingFingerprint({ code: 'sample-code', preview: true })
  assert.equal(preview.ok, false)
  assert.equal(preview.code, 'fingerprint-unavailable')

  const missing = await withPlugin(t, { verifySameAccount: true }, { deepseekAccount: {
    getState: async () => ({ status: 'credential-stored' }), getPlatformSession: async () => ({}), getProfile: async () => ({ status: 'failed' }),
  } })
  const blocked = await missing.api.pairingOpen()
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'same-account-unavailable')
  assert.equal(blocked.account.status, 'identity-missing')
  assert.equal(blocked.code, 'same-account-unavailable')
  assert.equal(blocked.canDisable, true)
})
