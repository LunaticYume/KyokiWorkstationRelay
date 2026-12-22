import assert from 'node:assert/strict'
import test from 'node:test'
import { isSyncable, normalizeRel, pruneRules, resolveMode, setRule } from '../src/treerules.js'

test('normalizeRel produces posix relative paths and rejects traversal', () => {
  assert.equal(normalizeRel('a\\b\\c'), 'a/b/c')
  assert.equal(normalizeRel('/a//b/'), 'a/b')
  assert.equal(normalizeRel('.'), '')
  assert.equal(normalizeRel('../escape'), '')
  assert.equal(normalizeRel('a/../b'), '')
  assert.equal(normalizeRel(null), '')
  assert.equal(normalizeRel('中文/目录'), '中文/目录')
})

test('resolveMode walks the ancestor chain, nearest rule winning', () => {
  const rules = { docs: 'exclude', 'docs/keep': 'include', 'src/generated': 'pause' }
  assert.equal(resolveMode(rules, ''), 'include', 'root default')
  assert.equal(resolveMode(rules, 'docs'), 'exclude')
  assert.equal(resolveMode(rules, 'docs/a.txt'), 'exclude')
  assert.equal(resolveMode(rules, 'docs/keep'), 'include')
  assert.equal(resolveMode(rules, 'docs/keep/deep/file.txt'), 'include')
  assert.equal(resolveMode(rules, 'src/generated/x.js'), 'pause')
  assert.equal(resolveMode(rules, 'src/app.js'), 'include')
  assert.equal(resolveMode({}, 'anything'), 'include')
  assert.equal(resolveMode(null, 'anything'), 'include')
})

test('deep nesting resolves at any depth', () => {
  const rules = { a: 'include', 'a/b/c/d': 'exclude' }
  assert.equal(isSyncable(rules, 'a/b/c/e.txt'), true)
  assert.equal(isSyncable(rules, 'a/b/c/d/e.txt'), false)
  assert.equal(resolveMode(rules, 'a/b/c/d/e/f/g/h.txt'), 'exclude')
})

test('pause withholds a subtree without meaning exclude', () => {
  const rules = { 'build/pause-me': 'pause' }
  assert.equal(resolveMode(rules, 'build/pause-me/x'), 'pause')
  assert.equal(isSyncable(rules, 'build/pause-me/x'), false)
})

test('setRule copies instead of mutating and inherit clears', () => {
  const base = { docs: 'exclude' }
  const added = setRule(base, 'docs/keep', 'include')
  assert.deepEqual(base, { docs: 'exclude' }, 'input untouched')
  assert.equal(added['docs/keep'], 'include')
  const cleared = setRule(added, 'docs/keep', 'inherit')
  assert.equal(cleared['docs/keep'], undefined)
  assert.throws(() => setRule(base, 'x', 'bogus'), /unknown mode/)
})

test('pruneRules drops traversal and inherit entries', () => {
  const pruned = pruneRules({ docs: 'exclude', 'x/y': 'inherit', '../evil': 'exclude', 'bad\\path': 'pause' })
  assert.deepEqual(pruned, { docs: 'exclude', 'bad/path': 'pause' })
})
