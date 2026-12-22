import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkVersions, readVersions } from '../scripts/pack.mjs'

function fixture(t, { pkgVersion, hostVersion }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-pack-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: pkgVersion }))
  fs.writeFileSync(path.join(dir, 'index.js'), `const VERSION = '${hostVersion}'\n`)
  return dir
}

test('readVersions reads both version fields', (t) => {
  const dir = fixture(t, { pkgVersion: '0.2.0', hostVersion: '0.2.0' })
  assert.deepEqual(readVersions(dir), { packageVersion: '0.2.0', hostVersion: '0.2.0' })
})

test('checkVersions passes when the two agree', (t) => {
  const dir = fixture(t, { pkgVersion: '0.2.0', hostVersion: '0.2.0' })
  assert.equal(checkVersions(dir), '0.2.0')
})

test('checkVersions refuses a drift with an actionable message', (t) => {
  const dir = fixture(t, { pkgVersion: '0.2.0', hostVersion: '0.1.0' })
  assert.throws(() => checkVersions(dir), /version mismatch.*0\.2\.0.*0\.1\.0/)
})

test('checkVersions refuses a missing host declaration', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-pack2-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0' }))
  fs.writeFileSync(path.join(dir, 'index.js'), 'const NOPE = 1\n')
  assert.throws(() => checkVersions(dir), /no `const VERSION`/)
})
