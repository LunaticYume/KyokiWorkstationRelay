import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

/** Minimal Cordis-shaped context that records what the plugin registers. */
function fakeContext(services = {}) {
  const provided = new Map()
  const remoteContributions = []
  const records = { warnings: [], infos: [] }
  const ctx = {
    logger: {
      info: (m) => records.infos.push(String(m)),
      warn: (m) => records.warnings.push(String(m)),
    },
    get: (key) => (key in services ? services[key] : undefined),
    provide: (key, value) => provided.set(key, value),
    inject: (names, factory) => factory({ typert: { register: (c) => { remoteContributions.push(c); return async () => {} } } }),
    provided,
    remoteContributions,
    records,
  }
  return ctx
}

function workspaceRegistry(entries) {
  return {
    list: () => entries.map((e) => ({
      id: e.id,
      path: e.path,
      title: e.title,
      sessionIds: e.sessionIds ?? [],
      createdAt: e.createdAt ?? null,
      updatedAt: e.updatedAt ?? null,
      status: () => 'ok',
    })),
  }
}

async function withPlugin(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-home-'))
  process.env.DSH_HOME = home
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const mod = await import('../index.js')
  return { mod, home }
}

test('apply provides the relay service and registers typert invocations', async (t) => {
  const { mod, home } = await withPlugin(t)
  const ctx = fakeContext({ workspaceRegistry: workspaceRegistry([{ id: 'w1', path: 'E:\\A', title: 'A' }]) })
  mod.apply(ctx, { enabled: true })

  assert.ok(ctx.provided.has('relay'), 'relay service provided')
  const api = ctx.provided.get('relay')
  for (const method of ['status', 'workspaces', 'partitions', 'savePartitions', 'shares', 'saveShare', 'removeShare', 'peers']) {
    assert.equal(typeof api[method], 'function', `${method} endpoint exists`)
  }

  const contribution = ctx.remoteContributions[0]
  assert.equal(contribution.package, '@local/kyoki-workstation-relay')
  assert.equal(contribution.face, 'host')
  const ids = contribution.invocations.map((i) => i.id)
  assert.ok(ids.includes('@local/kyoki-workstation-relay#relay/status'))
  assert.ok(ids.includes('@local/kyoki-workstation-relay#relay/saveShare'))
  assert.ok(fs.existsSync(path.join(home, 'storages', 'kyoki-workstation-relay')), 'storage dir created')
})

test('status reports counts and works without a workspace registry', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')
  const status = await api.status()
  assert.equal(status.enabled, true)
  assert.equal(status.counts.shares, 0)
  assert.equal(status.counts.peers, 0)

  const workspaces = await api.workspaces()
  assert.equal(workspaces.available, false, 'degrades without the registry')
  assert.deepEqual(workspaces.workspaces, [])
})

test('workspaces joins partitions and share registrations', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({
    workspaceRegistry: workspaceRegistry([
      { id: 'w1', path: 'E:\\A', title: 'A' },
      { id: 'w2', path: 'E:\\B', title: 'B' },
    ]),
  })
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  await api.savePartitions({
    groups: [{ id: 'g1', title: '学习', order: 0 }],
    members: { w1: { group: 'g1', order: 0 } },
  })
  await api.saveShare({ rootPath: 'E:\\A', workspaceId: 'w1' })

  const result = await api.workspaces()
  assert.equal(result.available, true)
  assert.equal(result.groups.length, 1)
  const w1 = result.workspaces.find((w) => w.id === 'w1')
  assert.equal(w1.group, 'g1')
  assert.ok(w1.shareId, 'share linked to its workspace')
  const w2 = result.workspaces.find((w) => w.id === 'w2')
  assert.equal(w2.group, null)
  assert.equal(w2.shareId, null)
})

test('share lifecycle validates input and persists', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  const bad = await api.saveShare({ mode: 'nonsense' })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /rootPath|mode/)

  const created = await api.saveShare({ rootPath: 'E:\\Work', title: 'Work' })
  assert.equal(created.ok, true)
  assert.equal(created.share.mode, 'send-receive')
  assert.equal(created.share.syncEnabled, true)
  assert.ok(created.share.shareId)

  // A follow-up patch reuses the identity and keeps unspecified fields.
  const patched = await api.saveShare({ shareId: created.share.shareId, mode: 'send-only' })
  assert.equal(patched.share.mode, 'send-only')
  assert.equal(patched.share.title, 'Work')

  const listed = await api.shares()
  assert.equal(listed.shares.length, 1)

  const removed = await api.removeShare(created.share.shareId)
  assert.equal(removed.ok, true)
  assert.equal((await api.shares()).shares.length, 0)

  const missing = await api.removeShare('nope')
  assert.equal(missing.ok, false)
})

test('savePartitions rejects malformed patches and keeps saved state', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  assert.equal((await api.savePartitions(null)).ok, false)
  assert.equal((await api.savePartitions({ groups: 'nope' })).ok, false)

  const saved = await api.savePartitions({ groups: [{ title: 'G' }], view: { density: 'cozy' } })
  assert.equal(saved.ok, true)
  assert.ok(saved.partitions.groups[0].id, 'group id generated')
  const reread = await api.partitions()
  assert.equal(reread.view.density, 'cozy')
})

test('rule shapes survive a share round-trip and traversal is dropped', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  const created = await api.saveShare({
    rootPath: 'E:\\Work',
    rules: { 'docs': 'exclude', 'docs/keep': 'include', '../escape': 'exclude' },
  })
  assert.equal(created.ok, true)
  const share = (await api.shares()).shares[0]
  assert.equal(share.rules.docs, 'exclude')
  assert.equal(share.rules['docs/keep'], 'include')
  assert.equal(share.rules['../escape'], undefined)
})

test('mapping a peer share needs an explicit local path', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  const empty = await api.mappings()
  assert.deepEqual(empty.pending, [])

  const refused = await api.mapShare({ shareId: 'x' })
  assert.equal(refused.ok, false, 'a pathless mapping is refused')

  const mapped = await api.mapShare({ shareId: 'peer-share', rootPath: 'E:\\Local\\proj', title: 'Their project' })
  assert.equal(mapped.ok, true)
  assert.equal(mapped.share.shareId, 'peer-share')
  assert.equal(mapped.share.rootPath, 'E:\\Local\\proj')
  assert.equal(mapped.share.title, 'Their project')
  assert.equal((await api.shares()).shares.length, 1)
})

test('dismissing an unknown mapping is reported, not silent', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')
  const result = await api.dismissMapping('nope')
  assert.equal(result.ok, false)
  assert.match(result.error, /not pending/)
})

test('a peer endpoint cannot be saved without its required fields', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  const noRoot = await api.savePeer({ kind: 'local-path' })
  assert.equal(noRoot.ok, false)
  assert.match(noRoot.error, /root required/)

  const noUrl = await api.savePeer({ kind: 'webdav' })
  assert.equal(noUrl.ok, false)
  assert.match(noUrl.error, /url required/)

  const noHost = await api.savePeer({ kind: 'sftp', root: '/srv/proj' })
  assert.equal(noHost.ok, false)
  assert.match(noHost.error, /host|username/)

  const ok = await api.savePeer({ kind: 'local-path', root: '\\\\wsl$\\Ubuntu\\home\\me\\proj' })
  assert.equal(ok.ok, true)

  const badKind = await api.savePeer({ kind: 'ftp' })
  assert.equal(badKind.ok, false)
})

test('a peer token is stored as a digest, never beside the record', async (t) => {
  const { mod } = await withPlugin(t)
  const ctx = fakeContext({})
  mod.apply(ctx, {})
  const api = ctx.provided.get('relay')

  // Built by concatenation so no literal token-shaped string appears in the file.
  const token = ['plain', 'test', 'token'].join('-')
  const saved = await api.savePeer({ kind: 'lan', url: 'https://192.168.1.9:34455', token })
  assert.equal(saved.ok, true)
  assert.equal(saved.peer.token, undefined, 'no plaintext token on the record')
  assert.match(saved.peer.tokenDigest, /^[0-9a-f]{64}$/)

  const listed = (await api.peers()).peers
  assert.equal(listed[0].hasToken, true)
  assert.equal(listed[0].token, undefined)
})
