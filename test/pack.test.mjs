import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkVersions, expectedTarballName, isMainModule, readVersions, resolvePackedTarball } from '../scripts/pack.mjs'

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

test('readVersions tolerates double quotes and arbitrary whitespace around VERSION', (t) => {
  const dir = fixture(t, { pkgVersion: '0.2.0', hostVersion: '0.2.0' })
  fs.writeFileSync(path.join(dir, 'index.js'), 'const \t VERSION\n  =\t"0.2.0";\n')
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

test('expectedTarballName follows pnpm naming for scoped and unscoped packages', () => {
  assert.equal(expectedTarballName('kyoki-workstation-relay', '0.9.13'), 'kyoki-workstation-relay-0.9.13.tgz')
  assert.equal(expectedTarballName('@local/kyoki-workstation-relay', '0.9.12'), 'local-kyoki-workstation-relay-0.9.12.tgz')
  assert.equal(expectedTarballName('plain-pkg', '1.2.3'), 'plain-pkg-1.2.3.tgz')
})

test('resolvePackedTarball takes the last output line and checks name and existence', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-pack-out-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const name = 'kyoki-workstation-relay'
  const version = '0.9.13'
  const expected = expectedTarballName(name, version)
  const good = path.join(dir, expected)
  fs.writeFileSync(good, 'tarball')
  assert.equal(resolvePackedTarball(`pack progress\r\n${good}\r\n`, { packageName: name, version, base: dir }), good)

  const wrong = path.join(dir, 'local-kyoki-workstation-relay-0.9.6.tgz')
  fs.writeFileSync(wrong, 'stale')
  const expectedPattern = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.throws(() => resolvePackedTarball(`${good}\n${wrong}\n`, { packageName: name, version, base: dir }), new RegExp(`unexpected tarball "local-kyoki-workstation-relay-0\\.9\\.6\\.tgz" \\(expected ${expectedPattern}\\)`))

  fs.rmSync(good)
  assert.throws(() => resolvePackedTarball(`${good}\n`, { packageName: name, version, base: dir }), /tarball not found/)
  assert.throws(() => resolvePackedTarball('\n', { packageName: name, version, base: dir }), /did not report a tarball path/)
})

test('entry guard compares real paths so a linked directory still runs pack', (t) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-pack-link-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const linked = path.join(dir, 'scripts-link')
  try {
    fs.symlinkSync(path.join(root, 'scripts'), linked, process.platform === 'win32' ? 'junction' : 'dir')
  } catch {
    t.skip('creating a directory link is not permitted here')
    return
  }
  const moduleUrl = pathToFileURL(path.join(root, 'scripts', 'pack.mjs')).href
  assert.equal(isMainModule(path.join(linked, 'pack.mjs'), moduleUrl), true)
  assert.equal(isMainModule(path.join(root, 'scripts', 'pack.mjs'), moduleUrl), true)
  assert.equal(isMainModule(path.join(linked, 'other.mjs'), moduleUrl), false)
  assert.equal(isMainModule(undefined, moduleUrl), false)
})

test('pack script never combines shell:true with an args array', () => {
  const source = fs.readFileSync(new URL('../scripts/pack.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /shell\s*:\s*true/)
})

test('the repository itself declares one version in package.json, index.js and README', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const version = checkVersions(root)
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
  assert.ok(readme.includes(`当前版本：**${version}**`), 'README current version must match package.json')
  assert.ok(readme.includes(`dist/kyoki-workstation-relay-${version}.tgz`), 'README install tarball name must match package.json')
})
