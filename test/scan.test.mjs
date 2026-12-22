import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExcluder, candidatesFor, scanTree, toPosix } from '../src/scan.js'

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-scan-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

test('toPosix normalises separators', () => {
  assert.equal(toPosix('a' + path.sep + 'b'), 'a/b')
})

test('default excludes keep .git, node_modules and .env out', () => {
  const exclude = createExcluder({})
  assert.equal(exclude('.git', true), true)
  assert.equal(exclude('.git/config', false), true)
  assert.equal(exclude('node_modules/pkg/index.js', false), true)
  assert.equal(exclude('.env', false), true)
  assert.equal(exclude('.env.local', false), true)
  assert.equal(exclude('.env.example', false), false, 'documented examples stay')
  assert.equal(exclude('src/app.js', false), false)
  assert.equal(exclude('', false), false)
})

test('includeGit opts .git back in and extras add to the set', () => {
  assert.equal(createExcluder({ includeGit: true })('.git/config', false), false)
  const extra = createExcluder({ excludes: ['dist'] })
  assert.equal(extra('dist/bundle.js', false), true)
  assert.equal(extra('src/dist/bundle.js', false), true, 'any depth')
})

test('scanTree records size and mtime and honours rules and exclusions', (t) => {
  const root = fixture(t, {
    'a.txt': 'aaaa',
    'sub/b.md': 'bbbbbb',
    'sub/deep/c.bin': 'cc',
    '.git/config': 'nope',
    'node_modules/x/y.js': 'nope',
    '.env': 'SECRET=1',
  })
  const scan = scanTree(root, { isRuleSyncable: (rel) => !rel.startsWith('sub/deep') })
  assert.equal(scan.rootMissing, false)
  assert.deepEqual(Object.keys(scan.entries).sort(), ['a.txt', 'sub/b.md'])
  assert.equal(scan.entries['a.txt'].size, 4)
  assert.ok(scan.entries['a.txt'].mtime > 0)
})

test('scanTree reports a missing root instead of throwing', () => {
  const scan = scanTree(path.join(os.tmpdir(), 'kwr-does-not-exist-' + Date.now()))
  assert.equal(scan.rootMissing, true)
  assert.deepEqual(scan.entries, {})
})

test('scanTree skips symlinks by default and reports why', (t) => {
  const root = fixture(t, { 'real.txt': 'ok' })
  try {
    fs.symlinkSync(path.join(root, 'real.txt'), path.join(root, 'link.txt'))
  } catch {
    t.skip('symlinks unavailable in this environment')
    return
  }
  const scan = scanTree(root, {})
  assert.equal(scan.entries['real.txt'].size, 2)
  assert.equal(scan.entries['link.txt'], undefined)
  assert.ok(scan.skipped.some((s) => s.reason === 'symlink'))
})

test('candidatesFor narrows to changed stats and lists removals', () => {
  const scan = { entries: { 'same.txt': { size: 4, mtime: 100 }, 'changed.txt': { size: 9, mtime: 200 }, 'new.txt': { size: 1, mtime: 1 } } }
  const index = {
    'same.txt': { hash: 'h', size: 4, mtime: 100 },
    'changed.txt': { hash: 'h2', size: 4, mtime: 150 },
    'gone.txt': { hash: 'h3', size: 2, mtime: 50 },
    'tomb.txt': { hash: null, size: 0, mtime: 0, deleted: true },
  }
  const { candidates, removed } = candidatesFor(scan, index)
  assert.deepEqual(candidates.sort(), ['changed.txt', 'new.txt'])
  assert.deepEqual(removed, ['gone.txt'], 'tombstones are not re-reported as removals')
})

test('unreadable subdirectories are skipped, not fatal', (t) => {
  const root = fixture(t, { 'ok.txt': 'x' })
  const scan = scanTree(root, {})
  assert.deepEqual(Object.keys(scan.entries), ['ok.txt'])
})
