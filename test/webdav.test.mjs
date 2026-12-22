import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parsePropfind, webdavEndpoint } from '../src/endpoints/webdav.js'
import { MIRROR_DIR, MIRROR_FILE } from '../src/endpoints/local-path.js'

const PROPFIND_BODY = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dav/docs/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dav/docs/report.txt</d:href>
    <d:propstat><d:prop>
      <d:getcontentlength>11</d:getcontentlength>
      <d:getlastmodified>Wed, 13 Dec 2026 10:00:00 GMT</d:getlastmodified>
      <d:getetag>"abc123"</d:getetag>
      <d:resourcetype/>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`

test('parsePropfind reads href, size, mtime, etag and collections', () => {
  const entries = parsePropfind(PROPFIND_BODY)
  assert.equal(entries.length, 3)
  const report = entries.find((entry) => entry.href.endsWith('report.txt'))
  assert.equal(report.size, 11)
  assert.equal(report.etag, 'abc123')
  assert.equal(report.isCollection, false)
  assert.ok(report.modified > 0)
  assert.equal(entries[0].isCollection, true)
})

test('parsePropfind tolerates an empty or foreign document', () => {
  assert.deepEqual(parsePropfind(''), [])
  assert.deepEqual(parsePropfind('<html><body>Not DAV</body></html>'), [])
})

/** A tiny in-memory WebDAV server covering the verbs this endpoint uses. */
function fakeDavServer(t) {
  const files = new Map([['docs/report.txt', Buffer.from('hello world')]])
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const rel = decodeURIComponent(url.pathname.replace(/^\/dav\/?/, '')).replace(/\/$/, '')

    if (request.method === 'PROPFIND') {
      const entries = []
      const prefix = rel === '' ? '' : rel + '/'
      entries.push(`<d:response><d:href>/dav/${rel ? rel + '/' : ''}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`)
      const seenDirs = new Set()
      for (const [name, buffer] of files) {
        if (!name.startsWith(prefix)) continue
        const remainder = name.slice(prefix.length)
        const slash = remainder.indexOf('/')
        if (slash !== -1) {
          const dir = prefix + remainder.slice(0, slash)
          if (!seenDirs.has(dir)) {
            seenDirs.add(dir)
            entries.push(`<d:response><d:href>/dav/${dir}/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`)
          }
          continue
        }
        entries.push(`<d:response><d:href>/dav/${name}</d:href><d:propstat><d:prop><d:getcontentlength>${buffer.length}</d:getcontentlength><d:getetag>"${buffer.length}"</d:getetag><d:resourcetype/></d:prop></d:propstat></d:response>`)
      }
      response.writeHead(207, { 'content-type': 'application/xml' })
      response.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${entries.join('')}</d:multistatus>`)
      return
    }

    if (request.method === 'GET') {
      const buffer = files.get(rel)
      if (!buffer) {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, { 'content-length': buffer.length })
      response.end(buffer)
      return
    }

    if (request.method === 'PUT') {
      const chunks = []
      request.on('data', (chunk) => chunks.push(chunk))
      request.on('end', () => {
        files.set(rel, Buffer.concat(chunks))
        response.writeHead(201).end()
      })
      return
    }

    if (request.method === 'MKCOL') {
      response.writeHead(201).end()
      return
    }

    if (request.method === 'MOVE') {
      const destination = new URL(request.headers.destination ?? '', 'http://localhost')
      const destRel = decodeURIComponent(destination.pathname.replace(/^\/dav\/?/, '')).replace(/\/$/, '')
      const buffer = files.get(rel)
      if (!buffer) {
        response.writeHead(404).end()
        return
      }
      files.set(destRel, buffer)
      files.delete(rel)
      response.writeHead(201).end()
      return
    }

    if (request.method === 'DELETE') {
      files.delete(rel)
      response.writeHead(204).end()
      return
    }

    response.writeHead(405).end()
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      t.after(() => new Promise((done) => server.close(done)))
      resolve({ url: `http://127.0.0.1:${port}/dav`, files })
    })
  })
}

test('the WebDAV endpoint lists, reads, writes and deletes', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-dav-'))
  t.after(() => fs.rmSync(mirrorDir, { recursive: true, force: true }))

  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  const listing = await endpoint.list()
  assert.ok(listing.has('docs/report.txt'), `listing: ${[...listing.keys()].join(', ')}`)
  const entry = listing.get('docs/report.txt')
  assert.equal(entry.size, 11)
  assert.equal(entry.hash, null, 'an unseen file reports no hash until read')

  const body = await endpoint.readFile('docs/report.txt')
  assert.equal(body.toString(), 'hello world')

  await endpoint.writeFile('new/file.txt', Buffer.from('written'), { hash: 'h1', mtime: Date.now() })
  assert.equal(dav.files.get('new/file.txt').toString(), 'written')
  assert.equal([...dav.files.keys()].some((name) => name.includes('.kwr-tmp-')), false, 'no temporary upload remains')
  assert.equal(fs.existsSync(path.join(mirrorDir, MIRROR_FILE)), true)

  await endpoint.deleteFile('docs/report.txt')
  assert.equal(dav.files.has('docs/report.txt'), false)
})

test('a read through the endpoint warms the mirror so the hash survives', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-dav2-'))
  t.after(() => fs.rmSync(mirrorDir, { recursive: true, force: true }))
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })

  await endpoint.remember('docs/report.txt', { hash: 'deadbeef', size: 11, mtime: 0, etag: '11' })
  const listing = await endpoint.list()
  assert.equal(listing.get('docs/report.txt').hash, 'deadbeef', 'a matching etag trusts the mirror')
})

test('the default mirror stays in the plugin temporary directory', (t) => {
  const peerId = `default-${process.pid}-${Date.now()}`
  const directory = `peer-${encodeURIComponent(peerId)}`
  const mirrorDir = path.join(os.tmpdir(), MIRROR_DIR, 'webdav', directory)
  t.after(() => fs.rmSync(mirrorDir, { recursive: true, force: true }))
  const endpoint = webdavEndpoint({ peerId, url: 'http://127.0.0.1:1/dav' })

  endpoint.remember('file.txt', { hash: 'h', size: 1, mtime: 1 })
  const file = path.join(mirrorDir, MIRROR_FILE)
  assert.equal(fs.existsSync(file), true)
  assert.ok(path.resolve(file).startsWith(path.resolve(os.tmpdir()) + path.sep))
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).files['file.txt'].hash, 'h')
})
