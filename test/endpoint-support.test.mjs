import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { hashBuffer } from '../src/hash.js'
import { localPathEndpoint, MIRROR_DIR, MIRROR_FILE } from '../src/endpoints/local-path.js'
import { sftpEndpoint } from '../src/endpoints/sftp.js'
import { webdavEndpoint } from '../src/endpoints/webdav.js'

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-endpoint-support-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('local-path records actual stat data so a restart reuses the mirror hash', async (t) => {
  const root = tmp(t)
  const endpoint = localPathEndpoint({ id: 'local', root })
  const body = Buffer.from('content')
  await endpoint.writeFile('file.txt', body, { hash: hashBuffer(body), mtime: 1_600_000_000_000 })

  const stat = fs.statSync(path.join(root, 'file.txt'))
  const saved = JSON.parse(fs.readFileSync(path.join(root, MIRROR_DIR, MIRROR_FILE), 'utf8'))
  assert.equal(saved.files['file.txt'].size, stat.size)
  assert.equal(saved.files['file.txt'].mtime, stat.mtimeMs)

  const reloaded = localPathEndpoint({ id: 'local', root })
  const entry = (await reloaded.list()).get('file.txt')
  assert.equal(entry.hash, hashBuffer(body))
  assert.equal(entry.mtime, stat.mtimeMs)
})

test('local-path invalidates an old mirror hash when a write has no hash', async (t) => {
  const root = tmp(t)
  const endpoint = localPathEndpoint({ id: 'local', root })
  await endpoint.writeFile('file.txt', Buffer.from('old'), { hash: hashBuffer(Buffer.from('old')) })
  await endpoint.writeFile('file.txt', Buffer.from('new'))
  assert.equal((await endpoint.list()).get('file.txt').hash, null)
})

test('mirror save failures include the mirror path and are not swallowed', (t) => {
  const dir = tmp(t)
  const blockedMirrorDir = path.join(dir, 'regular-file')
  fs.writeFileSync(blockedMirrorDir, 'not a directory')
  const endpoint = webdavEndpoint(
    { peerId: 'nas', url: 'http://127.0.0.1:1/dav' },
    { mirrorDir: blockedMirrorDir },
  )
  assert.throws(
    () => endpoint.remember('file.txt', { hash: 'h', size: 1, mtime: 1 }),
    (error) => {
      assert.match(error.message, /mirror: cannot save/)
      assert.match(error.message, /state\.json/)
      return true
    },
  )
})

test('sftp close is idempotent and a detached probe still closes after failure', async (t) => {
  const mirrorDir = tmp(t)
  const endpoint = sftpEndpoint({
    peerId: 'ssh',
    host: '127.0.0.1',
    username: 'unused',
    privateKeyPath: path.join(mirrorDir, 'missing-key.pem'),
    root: '/tmp',
  }, { mirrorDir })
  await endpoint.close()
  await endpoint.close()

  const detachedProbe = endpoint.probe
  await assert.rejects(detachedProbe(), /cannot read private key/)
  await endpoint.close()
})
