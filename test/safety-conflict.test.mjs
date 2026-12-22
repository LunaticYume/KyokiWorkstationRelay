import assert from 'node:assert/strict'
import test from 'node:test'
import { foldPath, pathProblem } from '../src/conflict.js'

test('pathProblem accepts ordinary nested and unicode paths', () => {
  for (const rel of [
    'a.txt',
    'docs/report.pdf',
    'a/b/c.bin',
    '.hidden',
    'report (conflict-peer-20261213-1830).txt',
    '蓝图/设计.md',
    'CONSOLE.txt',
    'COM10.txt',
    'a b.txt',
  ]) {
    assert.equal(pathProblem(rel), null, `safe path: ${rel}`)
  }
})

test('pathProblem rejects Windows reserved device names with or without an extension', () => {
  for (const rel of ['CON', 'con.txt', 'dir/PRN.md', 'AUX', 'NUL.tar.gz', 'COM1', 'com9.log', 'LPT1', 'lpt9.txt', 'dir/COM3.']) {
    assert.notEqual(pathProblem(rel), null, `reserved: ${rel}`)
  }
  for (const rel of ['CON.txt', 'nul', 'com1.log', 'LPT9']) {
    assert.match(pathProblem(rel), /reserved device name/, rel)
  }
  assert.equal(pathProblem('COM10.txt'), null)
  assert.equal(pathProblem('LPT0.txt'), null)
})

test('pathProblem rejects trailing dots/spaces, illegal/control characters and bad segments', () => {
  for (const rel of [
    'bad. ',
    'bad.',
    'dir /x.txt',
    'a<b.txt',
    'a>b.txt',
    'a"b.txt',
    'a|b.txt',
    'a?b.txt',
    'a*b.txt',
    'a\tb.txt',
    'a\u0000b.txt',
    'dir\\file.txt',
    'a//b.txt',
    '/absolute.txt',
    'a/./b.txt',
    'a/../b.txt',
    '',
    '.',
    '..',
  ]) {
    assert.notEqual(pathProblem(rel), null, `unsafe: ${JSON.stringify(rel)}`)
  }
  assert.match(pathProblem('bad. '), /trailing dot or space/)
  assert.match(pathProblem('a<b.txt'), /illegal character/)
  assert.match(pathProblem('a//b.txt'), /empty path segment/)
  assert.match(pathProblem('a/../b.txt'), /dot segment/)
})

test('pathProblem flags case and NFC segment collisions within one path', () => {
  assert.match(pathProblem('Docs/docs/file.txt'), /segment collision/)
  const decomposed = 'e\u0301'
  const composed = '\u00e9'
  assert.match(pathProblem(`${decomposed}.txt/${composed}.txt`), /segment collision/)
  assert.equal(pathProblem(`Docs/Other/file.txt`), null)
})

test('foldPath folds case and unicode normalisation', () => {
  assert.equal(foldPath('Report.md'), foldPath('report.md'))
  assert.equal(foldPath('e\u0301.txt'.normalize('NFD')), foldPath('e\u0301.txt'.normalize('NFC')))
})
