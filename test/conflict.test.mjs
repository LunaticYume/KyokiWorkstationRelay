import assert from 'node:assert/strict'
import test from 'node:test'
import { collisions, conflictName, describe, resolve } from '../src/conflict.js'
import { POLICIES } from '../src/conflict.js'

const conflictOp = (overrides = {}) => ({
  op: 'conflict',
  rel: 'docs/report.pdf',
  localHash: 'a'.repeat(64),
  remoteHash: 'b'.repeat(64),
  localSize: 10,
  remoteSize: 20,
  localMtime: 1000,
  remoteMtime: 2000,
  ...overrides,
})

test('keep-both preserves the peer copy under a conflict name', () => {
  const decision = resolve(conflictOp(), { policy: 'keep-both', deviceLabel: 'laptop', now: Date.UTC(2026, 11, 13, 10, 30) })
  assert.equal(decision.action, 'keep-both')
  assert.match(decision.conflictName, /^docs\/report \(conflict-laptop-\d{8}-\d{6}\)\.pdf$/)
  assert.equal(POLICIES.includes('keep-both'), true)
})

test('latest-mtime picks the newer side and still preserves the loser', () => {
  const remoteWins = resolve(conflictOp(), { policy: 'latest-mtime', deviceLabel: 'laptop', now: Date.UTC(2026, 11, 13) })
  assert.equal(remoteWins.action, 'take-remote')
  assert.ok(remoteWins.conflictName, 'loser is preserved')
  const localWins = resolve(conflictOp({ localMtime: 5000 }), { policy: 'latest-mtime', deviceLabel: 'laptop', now: Date.UTC(2026, 11, 13) })
  assert.equal(localWins.action, 'take-local')
})

test('ask parks the pair without touching either copy', () => {
  const decision = resolve(conflictOp(), { policy: 'ask' })
  assert.equal(decision.action, 'ask')
  assert.equal(decision.conflictName, undefined)
})

test('conflictName handles extensionless names and illegal characters', () => {
  assert.match(conflictName('Makefile', { deviceLabel: 'pc', now: 0 }), /^Makefile \(conflict-pc-.*\)$/)
  assert.match(conflictName('a/b noext', { deviceLabel: 'pc', now: 0 }), /^a\/b noext \(conflict-pc-.*\)$/)
  const evil = conflictName('dir/x.txt', { deviceLabel: 'bad<label>:x', now: 0 })
  assert.equal(/[<>:"/\\|?*]/.test(evil.split('/').pop()), false, 'illegal characters removed')
  assert.match(conflictName('dir/x.txt', { deviceLabel: '', now: 0 }), /conflict-peer-/)
})

test('collisions finds case and normalisation variants', () => {
  const found = collisions(['Report.md', 'report.md', 'other.txt'])
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].paths.sort(), ['Report.md', 'report.md'])

  const nfd = 'e\u0301.txt'.normalize('NFD')
  const nfc = 'e\u0301.txt'.normalize('NFC')
  assert.equal(collisions([nfd, nfc]).length, 1)

  assert.deepEqual(collisions(['a.txt', 'b.txt']), [])
})

test('describe renders an inbox entry', () => {
  const decision = resolve(conflictOp(), { policy: 'keep-both', deviceLabel: 'pc', now: 0 })
  const entry = describe(conflictOp(), decision)
  assert.equal(entry.rel, 'docs/report.pdf')
  assert.equal(entry.action, 'keep-both')
  assert.equal(entry.remote.size, 20)
  assert.ok(entry.preserveAs)
})
