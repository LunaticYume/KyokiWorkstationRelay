import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { isSafeId, safeChildPath } from '../src/ids.js'
import { mergeShares, reconcileMappings } from '../src/metadata-sync.js'
import { clearAccountCache } from '../src/account.js'
import { closePairingWindows, createPeerServer, openPairingWindow } from '../src/server.js'

test('isSafeId accepts generated and fixture ids and refuses path-shaped values', () => {
  for (const good of ['share-1', 'peer-a', 'claimant', 'A', '2f1c9c2e-4de1-4a8e-9a0f-123456789abc']) {
    assert.equal(isSafeId(good), true, good)
  }
  for (const bad of ['', '.', '..', '..\\evil', '../../evil', 'a/b', 'a\\b', 'C:evil', 'share\u0000x', '.hidden', 'a..b', 'x'.repeat(129), null, undefined, 42]) {
    assert.equal(isSafeId(bad), false, String(bad))
  }
})

test('safeChildPath keeps descendants under base and refuses traversal or absolute segments', () => {
  const base = path.resolve('kwr-ids-root')
  assert.equal(safeChildPath(base, 'shares', 'share-1'), path.join(base, 'shares', 'share-1'))
  for (const segments of [['..', 'outside'], ['shares', '..', '..', 'outside'], [path.resolve('elsewhere')], ['.']]) {
    const result = safeChildPath(base, ...segments)
    assert.ok(result === null || result.startsWith(base + path.sep), `must stay under base: ${segments.join(' / ')} → ${result}`)
    if (segments.includes('..') || path.isAbsolute(segments[0])) assert.equal(result, null)
  }
})

test('remote metadata with traversal-shaped share ids never becomes pending work', () => {
  const remote = {
    deviceId: 'remote',
    shares: [{ shareId: '..\\..\\escape', title: 'evil' }, { shareId: 'share-ok', title: 'ok' }],
  }
  const merged = mergeShares([], remote, { fromPeerId: 'p1' })
  assert.deepEqual(merged.pending.map((entry) => entry.shareId), ['share-ok'])
  const reconciled = reconcileMappings(
    [{ shareId: '..\\legacy', at: 1 }, { shareId: 'share-old', at: 2 }],
    [{ shareId: '../../new', at: 3 }, { shareId: 'share-new', at: 4 }],
    [],
  )
  assert.deepEqual(reconciled.map((entry) => entry.shareId).sort(), ['share-new', 'share-old'])
})

function fakeContext() {
  const provided = new Map()
  const ctx = {
    logger: { info() {}, warn() {} },
    get: () => undefined,
    provide: (key, value) => provided.set(key, value),
    inject: (names, factory) => factory({ typert: { register: () => async () => {} } }),
    effect: () => {},
  }
  return { ctx, provided }
}

test('host RPC boundaries refuse traversal-shaped shareId/peerId without writing', async (t) => {
  clearAccountCache()
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-ids-home-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const { ctx, provided } = fakeContext()
  const mod = await import('../index.js')
  mod.apply(ctx, {})
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    fs.rmSync(home, { recursive: true, force: true })
  })
  const api = provided.get('relay')
  assert.equal((await api.status()).version, '0.9.13')

  const rootPath = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-ids-share-'))
  t.after(() => fs.rmSync(rootPath, { recursive: true, force: true }))
  for (const bad of ['..\\evil', '../../evil', 'a/b', 'C:evil']) {
    const saved = await api.saveShare({ shareId: bad, rootPath, title: 'bad' })
    assert.equal(saved.ok, false, `saveShare rejects ${bad}`)
    assert.match(saved.error, /invalid shareId/)
  }
  assert.equal((await api.shares()).shares.length, 0)

  for (const bad of ['..\\evil', '../../evil', 'a/b']) {
    const saved = await api.savePeer({ peerId: bad, kind: 'local-path', root: rootPath })
    assert.equal(saved.ok, false, `savePeer rejects ${bad}`)
    assert.match(saved.error, /invalid peerId/)
  }
  assert.equal((await api.peers()).peers.length, 0)
  const goodPeer = await api.savePeer({ peerId: 'peer-a', kind: 'local-path', root: rootPath })
  assert.equal(goodPeer.ok, true, 'a well-formed peer is still accepted')

  for (const bad of ['..\\evil', '../../evil', 'a/b']) {
    assert.equal((await api.mapShare({ shareId: bad, rootPath })).ok, false)
    assert.equal((await api.removeShare(bad)).ok, false)
    assert.equal((await api.removePeer(bad)).ok, false)
    const mapped = await api.savePeerMapping({ peerId: 'peer-a', share: { remoteShareId: bad, status: 'pending' } })
    assert.equal(mapped.ok, false)
    assert.match(mapped.error, /invalid remoteShareId/)
  }
})

test('peer server announces the supplied appVersion and rejects invalid pairing peer ids', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-ids-server-'))
  const store = {
    root: path.join(base, 'store'),
    readShares: () => ({ version: 1, shares: [] }),
    readPeers: () => ({ version: 1, peers: [] }),
    writePeers: () => {},
    readPartitions: () => ({ version: 1, groups: [], members: {}, view: {} }),
  }
  const server = createPeerServer({ store, engine: { deviceId: 'host', async ensureScanned() {} }, config: {}, logger: { warn() {} }, appVersion: '9.9.9' })
  const bound = await server.start({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    closePairingWindows()
    await server.stop()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const url = `http://127.0.0.1:${bound.port}`
  const hello = await (await fetch(url + '/relay/peer/hello')).json()
  assert.equal(hello.version, '9.9.9')
  const window = openPairingWindow({ expectedFingerprint: null })
  const response = await fetch(url + '/relay/peer/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: window.code, peerId: '..\\evil' }),
  })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /invalid peerId/)
})
