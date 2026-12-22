import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import {
  commitPart, copyFileInChunks, ensurePart, fromBitmapBase64, isComplete, missingChunks, partPathOf,
  readChunk, readStreamToPart, removeQuietly, resolveInside, resumeState, setChunk, toBitmapBase64, writeChunk,
} from '../src/transfer.js'
import { CHUNK_SIZE, chunkCount, hashBuffer, hashFile, hashText } from '../src/hash.js'

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-transfer-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('resolveInside accepts share-relative paths and rejects escapes', () => {
  const root = path.resolve(os.tmpdir(), 'kwr-root')
  assert.equal(resolveInside(root, 'a/b.txt'), path.join(root, 'a', 'b.txt'))
  assert.equal(resolveInside(root, 'a\\b.txt'), path.join(root, 'a', 'b.txt'), 'backslashes normalised')
  for (const bad of ['', '../escape', 'a/../../x', '/abs/path', 'a//b', 'nul\u0000byte']) {
    assert.throws(() => resolveInside(root, bad), /path:/, `rejects ${JSON.stringify(bad)}`)
  }
})

test('chunk helpers split and reassemble a file', async (t) => {
  const dir = tmp(t)
  const size = CHUNK_SIZE + 137
  const payload = Buffer.alloc(size, 7)
  const source = path.join(dir, 'source.bin')
  fs.writeFileSync(source, payload)

  const count = chunkCount(size)
  assert.equal(count, 2)
  const bitmap = Buffer.alloc(Math.ceil(count / 8))
  assert.deepEqual(missingChunks(bitmap, count), [0, 1])

  const target = path.join(dir, 'nested', 'target.bin')
  const part = partPathOf(target)
  ensurePart(part, size)
  for (let index = 0; index < count; index += 1) {
    writeChunk(part, index, readChunk(source, index))
    setChunk(bitmap, index)
  }
  assert.equal(isComplete(bitmap, count), true)
  commitPart(part, target, { mtime: 1_700_000_000_000 })
  assert.equal(fs.existsSync(part), false)
  assert.equal(fs.statSync(target).size, size)
  assert.equal(fs.readFileSync(target).equals(payload), true)
  assert.ok(Math.abs(fs.statSync(target).mtimeMs - 1_700_000_000_000) < 2000, 'mtime carried across')
})

test('zero-length files need no chunks and still commit', (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'empty.txt')
  const part = partPathOf(target)
  ensurePart(part, 0)
  commitPart(part, target)
  assert.equal(fs.statSync(target).size, 0)
  assert.equal(chunkCount(0), 0)
  assert.equal(isComplete(Buffer.alloc(0), 0), true)
})

test('bitmap round-trips and a corrupt bitmap restarts from zero', () => {
  const bitmap = Buffer.alloc(2)
  setChunk(bitmap, 0)
  setChunk(bitmap, 9)
  const text = toBitmapBase64(bitmap)
  const restored = fromBitmapBase64(text, 16)
  assert.deepEqual(missingChunks(restored, 16), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15])

  const corrupt = fromBitmapBase64('not-base64-!!', 16)
  assert.equal(missingChunks(corrupt, 16).length, 16, 'unknown state means send everything')
})

test('resumeState reports only the chunks still missing', () => {
  const size = CHUNK_SIZE * 3
  const bitmap = Buffer.alloc(1)
  setChunk(bitmap, 1)
  const state = resumeState(size, toBitmapBase64(bitmap))
  assert.equal(state.count, 3)
  assert.deepEqual(state.missing, [0, 2])
  assert.equal(state.complete, false)
})

test('hashFile is stable, streams, and hashes text consistently', async (t) => {
  const dir = tmp(t)
  const file = path.join(dir, 'h.txt')
  fs.writeFileSync(file, 'hello world')
  const digest = await hashFile(file)
  assert.match(digest, /^[0-9a-f]{64}$/)
  assert.equal(digest, await hashFile(file), 'deterministic')
  assert.equal(hashText('hello world').length, 64)
})

test('an aborted hash rejects instead of resolving', async (t) => {
  const dir = tmp(t)
  const file = path.join(dir, 'big.bin')
  fs.writeFileSync(file, Buffer.alloc(CHUNK_SIZE * 2, 1))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(hashFile(file, controller.signal))
  // Await the destroyed stream's error event so no activity outlives the test.
  await new Promise((resolve) => setImmediate(resolve))
})

test('removeQuietly ignores a missing file', (t) => {
  const dir = tmp(t)
  removeQuietly(path.join(dir, 'nope.kwr-part'))
})

test('copyFileInChunks streams a large file and commits its hash and mtime', async (t) => {
  const dir = tmp(t)
  const source = path.join(dir, 'source.bin')
  const target = path.join(dir, 'nested', 'target.bin')
  const payload = Buffer.alloc(CHUNK_SIZE * 2 + 317, 0x5a)
  fs.writeFileSync(source, payload)
  const mtime = 1_700_000_000_000

  const result = await copyFileInChunks(source, target, {
    expectedSize: payload.length,
    expectedHash: hashBuffer(payload),
    mtime,
  })
  assert.equal(result.size, payload.length)
  assert.equal(result.hash, hashBuffer(payload))
  assert.equal(result.target, target)
  assert.equal(fs.existsSync(result.partFile), false)
  assert.equal(fs.readFileSync(target).equals(payload), true)
  assert.ok(Math.abs(fs.statSync(target).mtimeMs - mtime) < 2000)
})

test('readStreamToPart commits a zero-byte stream', async (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'empty.bin')
  const result = await readStreamToPart(Readable.from([]), target)
  assert.equal(result.size, 0)
  assert.equal(result.hash, hashBuffer(Buffer.alloc(0)))
  assert.equal(fs.statSync(target).size, 0)
})

test('a failed stream preserves the old target and cleans its partial file', async (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'target.bin')
  fs.writeFileSync(target, 'last known good')
  let sent = false
  const source = new Readable({
    read() {
      if (sent) {
        this.destroy(new Error('source disconnected'))
        return
      }
      sent = true
      this.push(Buffer.alloc(CHUNK_SIZE, 1))
    },
  })

  await assert.rejects(readStreamToPart(source, target), /source disconnected/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'last known good')
  assert.equal(fs.existsSync(partPathOf(target)), false)
})

test('keepPartOnError retains a partial file but never commits it', async (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'target.bin')
  fs.writeFileSync(target, 'old')
  let sent = false
  const source = new Readable({
    read() {
      if (sent) {
        this.destroy(new Error('read failed'))
        return
      }
      sent = true
      this.push(Buffer.alloc(128, 1))
    },
  })
  await assert.rejects(readStreamToPart(source, target, { keepPartOnError: true }), /read failed/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'old')
  assert.equal(fs.existsSync(partPathOf(target)), true)
})

test('a hash mismatch removes the new part instead of replacing good data', async (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'target.txt')
  fs.writeFileSync(target, 'old')
  await assert.rejects(
    readStreamToPart(Readable.from(['new']), target, { expectedHash: hashText('different') }),
    /hash mismatch/,
  )
  assert.equal(fs.readFileSync(target, 'utf8'), 'old')
  assert.equal(fs.existsSync(partPathOf(target)), false)
})

test('a locked commit keeps both the old target and complete part', async (t) => {
  const dir = tmp(t)
  const target = path.join(dir, 'target.txt')
  const part = partPathOf(target)
  fs.writeFileSync(target, 'old')
  fs.writeFileSync(part, 'complete new content')
  const rename = fs.renameSync
  fs.renameSync = () => {
    const error = new Error('simulated locked target')
    error.code = 'EBUSY'
    throw error
  }
  try {
    assert.throws(
      () => commitPart(part, target),
      (error) => {
        assert.equal(error.code, 'EBUSY')
        assert.equal(error.partFile, part)
        if (process.platform === 'win32') assert.match(error.message, /Close the application|permissions/)
        return true
      },
    )
  } finally {
    fs.renameSync = rename
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'old')
  assert.equal(fs.readFileSync(part, 'utf8'), 'complete new content')
})
