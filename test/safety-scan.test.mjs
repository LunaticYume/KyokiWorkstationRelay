import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { scanTree } from '../src/scan.js'

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-scan-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

function patchReaddir(t, predicate, replacement) {
  const original = fs.readdirSync
  fs.readdirSync = function (candidate, ...args) {
    const result = original.call(fs, candidate, ...args)
    if (predicate(path.resolve(String(candidate)))) return replacement(result)
    return result
  }
  t.after(() => { fs.readdirSync = original })
  return () => { fs.readdirSync = original }
}

test('a clean scan reports complete and excludes only excluded entries', (t) => {
  const root = fixture(t, { 'a.txt': 'aaaa', 'sub/b.txt': 'bb', '.git/config': 'nope', '.env': 'SECRET=1' })
  const scan = scanTree(root, {})
  assert.equal(scan.complete, true)
  assert.equal(scan.truncated, false)
  assert.deepEqual(Object.keys(scan.entries).sort(), ['a.txt', 'sub/b.txt'])
})

test('symlink skips do not make a scan incomplete', (t) => {
  const root = fixture(t, { 'real.txt': 'ok' })
  try {
    fs.symlinkSync(path.join(root, 'real.txt'), path.join(root, 'link.txt'))
  } catch {
    t.skip('symlinks unavailable in this environment')
    return
  }
  const scan = scanTree(root, {})
  assert.ok(scan.skipped.some((entry) => entry.reason === 'symlink'))
  assert.equal(scan.complete, true)
})

test('an unreadable subdirectory makes the scan incomplete and is recorded', (t) => {
  const root = fixture(t, { 'ok.txt': 'x', 'locked/secret.txt': 'hidden' })
  const locked = path.join(root, 'locked')
  patchReaddir(t, (candidate) => candidate === path.resolve(locked), () => {
    const error = new Error('EACCES: permission denied')
    error.code = 'EACCES'
    throw error
  })
  const scan = scanTree(root, {})
  assert.equal(scan.complete, false)
  assert.deepEqual(Object.keys(scan.entries), ['ok.txt'])
  const skipped = scan.skipped.find((entry) => entry.path === 'locked')
  assert.equal(skipped.reason, 'unreadable')
  assert.match(skipped.detail, /EACCES/)
})

test('a failed stat makes the scan incomplete', (t) => {
  const root = fixture(t, { 'ok.txt': 'x', 'busy.txt': 'y' })
  const busy = path.join(root, 'busy.txt')
  const original = fs.statSync
  fs.statSync = function (candidate, ...args) {
    if (path.resolve(String(candidate)) === path.resolve(busy)) {
      const error = new Error('EBUSY: resource busy')
      error.code = 'EBUSY'
      throw error
    }
    return original.call(fs, candidate, ...args)
  }
  t.after(() => { fs.statSync = original })
  const scan = scanTree(root, {})
  assert.equal(scan.complete, false)
  assert.equal(scan.entries['busy.txt'], undefined)
  const skipped = scan.skipped.find((entry) => entry.path === 'busy.txt')
  assert.equal(skipped.reason, 'stat-failed')
})

test('truncation makes the scan incomplete', (t) => {
  const root = fixture(t, { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' })
  const scan = scanTree(root, { maxEntries: 2 })
  assert.equal(scan.truncated, true)
  assert.equal(scan.complete, false)
  assert.equal(Object.keys(scan.entries).length, 2)
})

test('a non-regular file makes the scan incomplete', (t) => {
  const root = fixture(t, { 'ok.txt': 'x' })
  patchReaddir(t, (candidate) => candidate === path.resolve(root), (list) => [
    ...list,
    { name: 'odd.sock', isSymbolicLink: () => false, isDirectory: () => false, isFile: () => false },
  ])
  const scan = scanTree(root, {})
  assert.equal(scan.complete, false)
  assert.ok(scan.skipped.some((entry) => entry.path === 'odd.sock' && entry.reason === 'not-a-regular-file'))
})

test('a missing root and a non-directory root are incomplete', (t) => {
  const missing = scanTree(path.join(os.tmpdir(), `kwr-missing-${process.pid}-${Date.now()}`))
  assert.equal(missing.rootMissing, true)
  assert.equal(missing.complete, false)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-safety-scan-file-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'file.txt')
  fs.writeFileSync(file, 'x')
  const notDir = scanTree(file)
  assert.equal(notDir.rootMissing, false)
  assert.equal(notDir.complete, false)
  assert.equal(notDir.skipped[0].reason, 'not-a-directory')
})
