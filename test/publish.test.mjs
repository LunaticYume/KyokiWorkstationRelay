import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('package identity matches the host export, bundle patch and client registration', () => {
  assert.equal(pkg.name, 'kyoki-workstation-relay')
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.publishConfig?.access, 'public')
  assert.equal(pkg.publishConfig?.registry, 'https://registry.npmjs.org/')
  assert.equal(pkg.repository?.url, 'git+https://github.com/LunaticYume/KyokiWorkstationRelay.git')
  assert.equal(pkg.homepage, 'https://github.com/LunaticYume/KyokiWorkstationRelay#readme')
  assert.equal(pkg.bugs?.url, 'https://github.com/LunaticYume/KyokiWorkstationRelay/issues')
  assert.match(pkg.scripts?.prepublishOnly ?? '', /node --expose-gc --test/)

  const host = read('index.js')
  assert.match(host, new RegExp(`export const name = '${escape(pkg.name)}'`))
  const patch = read('cordis.patch.yml')
  assert.match(patch, new RegExp(`^\\s*name: ${escape(pkg.name)}$`, 'm'))
  const client = read(pkg.exports['./client'])
  assert.match(client, new RegExp(`id: '${escape(pkg.name)}'`))
  assert.match(client, new RegExp(`'${escape(pkg.name)}: locale'`))
})

test('published files include runtime and user details but exclude tests and internal prompts', () => {
  const files = pkg.files ?? []
  for (const required of ['index.js', 'cordis.patch.yml', 'src', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg']) {
    assert.ok(files.includes(required), `publish whitelist keeps ${required}`)
  }
  assert.ok(files.includes(pkg.exports['./client'].replace(/^\.\//, '')), 'publish whitelist keeps the client bundle')
  assert.ok(!files.includes('docs'), 'internal prompt docs are not published wholesale')
  assert.ok(!files.some((entry) => /(^|\/)(test|tests|docs\/prompts|node_modules)(\/|$)/.test(entry)), 'no test or prompt tree is published')
  assert.ok(!files.some((entry) => /(^|\/)\.env/.test(entry)), 'no environment files are published')
})
