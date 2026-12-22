import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { hashBuffer, hashStream } from '../src/hash.js'
import { webdavEndpoint } from '../src/endpoints/webdav.js'

function tmp(t, prefix = 'kwr-safety-endpoint-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('hashStream matches hashBuffer for empty, chunked and binary streams', async () => {
  assert.equal(await hashStream(Readable.from([])), hashBuffer(Buffer.alloc(0)))
  const payload = Buffer.alloc(1024 * 1024 + 123, 0x5a)
  const chunked = Readable.from([payload.subarray(0, 1000), payload.subarray(1000, 700_000), payload.subarray(700_000)])
  assert.equal(await hashStream(chunked), hashBuffer(payload))
})

test('hashStream rejects when the source stream errors', async () => {
  const source = new Readable({
    read() {
      this.destroy(new Error('stream broke'))
    },
  })
  await assert.rejects(hashStream(source), /stream broke/)
})

/** A WebDAV test server with MOVE support and switchable failure modes. */
function fakeDavServer(t) {
  const files = new Map([['docs/report.txt', Buffer.from('hello world')]])
  const control = {
    failPut: false,
    abortPut: false,
    rejectMoveStatus: 0,
    putCount: 0,
    moveCount: 0,
    deleteCount: 0,
    failPropfindDir: null,
  }
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const rel = decodeURIComponent(url.pathname.replace(/^\/dav\/?/, '')).replace(/\/$/, '')

    if (request.method === 'PROPFIND') {
      if (control.failPropfindDir !== null && rel === control.failPropfindDir) {
        response.writeHead(500).end()
        return
      }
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
      control.putCount += 1
      if (control.failPut) {
        request.resume()
        request.on('end', () => response.writeHead(500).end())
        return
      }
      if (control.abortPut) {
        request.on('error', () => {})
        request.once('data', (chunk) => {
          // Simulate a server that stores a partial temp object before the
          // connection dies: cleanup must remove it, the old target stays.
          files.set(rel, chunk)
          request.destroy()
          response.destroy()
        })
        return
      }
      const chunks = []
      request.on('data', (chunk) => chunks.push(chunk))
      request.on('end', () => {
        files.set(rel, Buffer.concat(chunks))
        response.writeHead(201).end()
      })
      return
    }

    if (request.method === 'MOVE') {
      control.moveCount += 1
      if (control.rejectMoveStatus) {
        request.resume()
        response.writeHead(control.rejectMoveStatus).end()
        return
      }
      const destination = new URL(request.headers.destination ?? '', 'http://localhost')
      const destRel = decodeURIComponent(destination.pathname.replace(/^\/dav\/?/, '')).replace(/\/$/, '')
      const buffer = files.get(rel)
      if (!buffer) {
        response.writeHead(404).end()
        return
      }
      if (request.headers.overwrite !== 'T' && files.has(destRel)) {
        response.writeHead(412).end()
        return
      }
      files.set(destRel, buffer)
      files.delete(rel)
      response.writeHead(201).end()
      return
    }

    if (request.method === 'MKCOL') {
      response.writeHead(201).end()
      return
    }

    if (request.method === 'DELETE') {
      control.deleteCount += 1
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
      resolve({ url: `http://127.0.0.1:${port}/dav`, files, control })
    })
  })
}

function tempKeys(files) {
  return [...files.keys()].filter((name) => name.includes('.kwr-tmp-'))
}

test('WebDAV writeFile replaces via a same-directory temp and MOVE', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = tmp(t)
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  await endpoint.writeFile('docs/report.txt', Buffer.from('replaced atomically'), { hash: 'h1', mtime: Date.now() })
  assert.equal(dav.files.get('docs/report.txt').toString(), 'replaced atomically')
  assert.equal(dav.control.moveCount, 1)
  assert.equal(dav.control.putCount, 1)
  assert.deepEqual(tempKeys(dav.files), [], 'no temporary upload remains')
})

test('WebDAV writeFileStream replaces via MOVE and keeps no temp', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = tmp(t)
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  const payload = Buffer.alloc(256 * 1024, 0x33)
  await endpoint.writeFileStream('docs/report.txt', Readable.from([payload.subarray(0, 100_000), payload.subarray(100_000)]), {
    hash: hashBuffer(payload),
    size: payload.length,
    mtime: Date.now(),
  })
  assert.equal(dav.files.get('docs/report.txt').equals(payload), true)
  assert.equal(dav.control.moveCount, 1)
  assert.deepEqual(tempKeys(dav.files), [])
})

test('a failed WebDAV PUT preserves the old file and cleans up the temp', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = tmp(t)
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  dav.control.failPut = true
  await assert.rejects(
    endpoint.writeFile('docs/report.txt', Buffer.from('should not land'), { hash: 'h2', mtime: Date.now() }),
    /PUT/,
  )
  dav.control.failPut = false
  assert.equal(dav.files.get('docs/report.txt').toString(), 'hello world', 'old content intact')
  assert.deepEqual(tempKeys(dav.files), [], 'failed upload temp removed')
  assert.equal(dav.control.moveCount, 0)
  assert.ok(dav.control.deleteCount >= 1)
})

test('an interrupted WebDAV PUT preserves the old file and removes a partial temp', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = tmp(t)
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  dav.control.abortPut = true
  const payload = Buffer.alloc(512 * 1024, 0x44)
  await assert.rejects(
    endpoint.writeFileStream('docs/report.txt', Readable.from([payload]), {
      hash: hashBuffer(payload),
      size: payload.length,
      mtime: Date.now(),
    }),
  )
  dav.control.abortPut = false
  assert.equal(dav.files.get('docs/report.txt').toString(), 'hello world', 'old content intact after abort')
  assert.deepEqual(tempKeys(dav.files), [], 'partial temp cleaned up')
  assert.equal(dav.control.moveCount, 0)
})

test('a WebDAV server refusing MOVE gets a clear error and keeps the old file', async (t) => {
  for (const status of [405, 501]) {
    const dav = await fakeDavServer(t)
    const mirrorDir = tmp(t)
    const endpoint = webdavEndpoint({ peerId: `nas-${status}`, url: dav.url }, { mirrorDir })
    dav.control.rejectMoveStatus = status
    await assert.rejects(
      endpoint.writeFile('docs/report.txt', Buffer.from('must not overwrite'), { hash: 'h3', mtime: Date.now() }),
      (error) => {
        assert.match(error.message, /MOVE/)
        assert.match(error.message, new RegExp(String(status)))
        assert.match(error.message, /atomic/i)
        return true
      },
    )
    dav.control.rejectMoveStatus = 0
    assert.equal(dav.files.get('docs/report.txt').toString(), 'hello world', 'old content intact')
    assert.deepEqual(tempKeys(dav.files), [], 'temp removed after refused MOVE')
    assert.equal(dav.control.moveCount, 1)
  }
})

test('a failed PROPFIND marks the WebDAV listing incomplete', async (t) => {
  const dav = await fakeDavServer(t)
  const mirrorDir = tmp(t)
  const endpoint = webdavEndpoint({ peerId: 'nas', url: dav.url }, { mirrorDir })
  const clean = await endpoint.list()
  assert.equal(clean.complete, true)
  assert.equal(clean.has('docs/report.txt'), true)

  dav.control.failPropfindDir = 'docs'
  const partial = await endpoint.list()
  assert.equal(partial.complete, false)
  assert.equal(partial.has('docs/report.txt'), false)
  assert.ok(partial.errors.length >= 1)
  assert.match(partial.errors[0], /PROPFIND/)
})
