import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

function fakeContext(services = {}) {
  const provided = new Map()
  const ctx = {
    logger: { info() {}, warn() {} },
    get: (key) => (key in services ? services[key] : undefined),
    provide: (key, value) => provided.set(key, value),
    inject: (names, factory) => factory({ typert: { register: () => async () => {} } }),
    provided,
  }
  return ctx
}

async function withPlugin(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-rule-'))
  process.env.DSH_HOME = home
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const mod = await import('../index.js')
  const ctx = fakeContext({})
  mod.apply(ctx, { enabled: false })
  return { api: ctx.provided.get('relay'), home }
}

test('a rule write persists and is returned as the full rules map', async (t) => {
  const { api } = await withPlugin(t)
  await api.saveShare({ shareId: 's1', rootPath: 'E:\\Work', rules: { docs: 'exclude' } })
  const result = await api.setTreeRule({ shareId: 's1', rel: 'docs/keep', mode: 'include' })
  assert.equal(result.ok, true)
  assert.equal(result.rel, 'docs/keep')
  assert.deepEqual(result.rules, { docs: 'exclude', 'docs/keep': 'include' })

  const reread = (await api.shares()).shares[0]
  assert.equal(reread.rules['docs/keep'], 'include', 'persisted in the share document')
})

test('inherit clears a rule instead of storing an inherit entry', async (t) => {
  const { api } = await withPlugin(t)
  await api.saveShare({ shareId: 's1', rootPath: 'E:\\Work', rules: { docs: 'exclude' } })
  const result = await api.setTreeRule({ shareId: 's1', rel: 'docs', mode: 'inherit' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.rules, {})
})

test('backslash and traversal inputs are normalised or refused', async (t) => {
  const { api } = await withPlugin(t)
  await api.saveShare({ shareId: 's1', rootPath: 'E:\\Work' })
  const ok = await api.setTreeRule({ shareId: 's1', rel: 'docs\\keep', mode: 'pause' })
  assert.equal(ok.rel, 'docs/keep')

  const escape = await api.setTreeRule({ shareId: 's1', rel: '../evil', mode: 'exclude' })
  assert.equal(escape.ok, false)
  const abs = await api.setTreeRule({ shareId: 's1', rel: '/etc', mode: 'exclude' })
  assert.equal(abs.ok, false)
})

test('invalid mode, share and id are refused with structured errors', async (t) => {
  const { api } = await withPlugin(t)
  await api.saveShare({ shareId: 's1', rootPath: 'E:\\Work' })
  assert.equal((await api.setTreeRule({ shareId: 's1', rel: 'x', mode: 'nope' })).ok, false)
  assert.equal((await api.setTreeRule({ shareId: 'ghost', rel: 'x', mode: 'include' })).ok, false)
  assert.equal((await api.setTreeRule({ shareId: '', rel: 'x', mode: 'include' })).ok, false)
})

test('a written rule is visible through shareDirs with the right source', async (t) => {
  const { api } = await withPlugin(t)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-rule-root-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'docs', 'keep'), { recursive: true })
  await api.saveShare({ shareId: 's1', rootPath: root })
  await api.setTreeRule({ shareId: 's1', rel: 'docs', mode: 'exclude' })
  await api.setTreeRule({ shareId: 's1', rel: 'docs/keep', mode: 'include' })

  const top = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.equal(top.dirs[0].mode, 'exclude')
  assert.equal(top.dirs[0].ruleSource, 'self')
  const inner = await api.shareDirs({ shareId: 's1', dir: 'docs' })
  assert.equal(inner.dirs[0].mode, 'include')
  assert.equal(inner.dirs[0].ruleSource, 'self')
})
