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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-dirs-'))
  process.env.DSH_HOME = home
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const mod = await import('../index.js')
  const ctx = fakeContext({})
  mod.apply(ctx, { enabled: false })
  return { api: ctx.provided.get('relay'), home }
}

function plant(t, tree) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-root-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

test('shareDirs lists only direct subdirectories with resolved rule modes', async (t) => {
  const { api } = await withPlugin(t)
  const root = plant(t, {
    'a/file.txt': 'x',
    'a/deep/x.txt': 'x',
    'b/y.txt': 'x',
    'docs/keep/z.txt': 'x',
    '.git/config': 'x',
    'node_modules/pkg/i.js': 'x',
    '.env': 'x',
  })
  await api.saveShare({ shareId: 's1', title: 'S', rootPath: root, rules: { b: 'pause', docs: 'exclude', 'docs/keep': 'include' } })

  const result = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.equal(result.ok, true)
  assert.equal(result.unreadable, false)
  const names = result.dirs.map((dir) => dir.name)
  assert.deepEqual(names.sort(), ['a', 'b', 'docs'], 'files, .git, node_modules and grandchildren never appear')
  const byName = Object.fromEntries(result.dirs.map((dir) => [dir.name, dir]))
  assert.equal(byName.b.mode, 'pause')
  assert.equal(byName.b.ruleSource, 'self')
  assert.equal(byName.a.mode, 'include')
  assert.equal(byName.a.ruleSource, 'default')

  const nested = await api.shareDirs({ shareId: 's1', dir: 'docs' })
  assert.deepEqual(nested.dirs.map((dir) => dir.rel), ['docs/keep'])
  assert.equal(nested.dirs[0].mode, 'include')
  assert.equal(nested.dirs[0].ruleSource, 'self')

  const deeper = await api.shareDirs({ shareId: 's1', dir: 'a' })
  assert.equal(deeper.dirs[0].rel, 'a/deep')
  assert.equal(deeper.dirs[0].ruleSource, 'default')
})

test('includeGit reopens the .git directory in listings', async (t) => {
  const { api } = await withPlugin(t)
  const root = plant(t, { '.git/objects/x': 'x', 'src/app.js': 'x' })
  await api.saveShare({ shareId: 's1', rootPath: root, includeGit: true })
  const result = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.ok(result.dirs.some((dir) => dir.name === '.git'))
})

test('traversal and absolute dirs are rejected, unknown shares refuse', async (t) => {
  const { api } = await withPlugin(t)
  const root = plant(t, { 'a/x.txt': 'x' })
  await api.saveShare({ shareId: 's1', rootPath: root })
  for (const bad of ['..', '../escape', 'a/../../x', '/abs', 'C:\\\\abs']) {
    const result = await api.shareDirs({ shareId: 's1', dir: bad })
    assert.equal(result.ok, false, `rejects ${bad}`)
  }
  const missing = await api.shareDirs({ shareId: 'nope', dir: '' })
  assert.equal(missing.ok, false)
  const emptyId = await api.shareDirs({ shareId: ' ', dir: '' })
  assert.equal(emptyId.ok, false)
})

test('an unreadable directory degrades to a flag instead of an error', async (t) => {
  const { api } = await withPlugin(t)
  await api.saveShare({ shareId: 's1', rootPath: path.join(os.tmpdir(), `kwr-missing-${Date.now()}`) })
  const result = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.equal(result.ok, true)
  assert.equal(result.unreadable, true)
  assert.deepEqual(result.dirs, [])
})

test('listings are name-sorted and capped at 500 with a truncation flag', async (t) => {
  const { api } = await withPlugin(t)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-many-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (let index = 0; index < 505; index += 1) {
    fs.mkdirSync(path.join(root, `dir${String(index).padStart(4, '0')}`))
  }
  await api.saveShare({ shareId: 's1', rootPath: root })
  const result = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.equal(result.dirs.length, 500)
  assert.equal(result.truncated, true)
  const names = result.dirs.map((dir) => dir.name)
  assert.deepEqual([...names].sort(), names, 'sorted by name')
})

test('symlinked directories are skipped', async (t) => {
  const { api } = await withPlugin(t)
  const root = plant(t, { 'real/x.txt': 'x' })
  try {
    fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction')
  } catch {
    t.skip('symlinks unavailable in this environment')
    return
  }
  await api.saveShare({ shareId: 's1', rootPath: root })
  const result = await api.shareDirs({ shareId: 's1', dir: '' })
  assert.deepEqual(result.dirs.map((dir) => dir.name), ['real'])
})
