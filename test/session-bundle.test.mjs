import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  assertBundleIntegrity,
  hashEvent,
  normalizeBundle,
  readBundle,
  writeBundle,
} from '../src/session-sync/bundle.js'
import { bundleContentDigest } from '../src/session-sync/compare.js'

function tmpDir(t, prefix = 'kyoki-sess-bundle-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

function msg(seq, text, extra = {}) {
  return { type: 'message', seq, time: 1700000000000 + seq * 1000, data: { text }, ...extra }
}

function makeFixture() {
  const fileBytes = Buffer.from('attachment payload: quarterly report\n')
  const imgBytes = Buffer.from('fake-png-bytes-0123456789')
  const fileId = `sha256:${sha256(fileBytes)}`
  const imgId = `sha256:${sha256(imgBytes)}`
  const rootEvents = [
    {
      type: 'message',
      seq: 0,
      time: 1700000000000,
      data: {
        text: 'hello 世界',
        blocks: [{ type: 'file', attachment: { attachmentId: fileId, bytes: fileBytes.length, name: 'report.txt' } }],
      },
    },
    { type: 'message', seq: 1, time: 1700000001000, data: { text: 'second' } },
  ]
  const childEvents = [
    {
      type: 'message',
      seq: 0,
      time: 1700000002000,
      data: {
        blocks: [{ type: 'image', attachment: { attachmentId: imgId, bytes: imgBytes.length, mediaType: 'image/png', width: 8, height: 8 } }],
      },
    },
  ]
  const manifest = {
    schema: 'kyoki.session-bundle/v1',
    bundleId: 'bundle-fixture-1',
    sourceDeviceId: 'device-a',
    revision: 3,
    appVersion: '0.3.0',
    dshVersion: '0.3.0-rc.4',
    sessionFormat: 4,
    rootSessionId: 'session-root',
    sourceProjectKey: 'project-key',
    sourceRootCwd: '/work/project',
    sessions: [
      {
        sessionId: 'session-root',
        parentSessionId: null,
        origin: null,
        delegationDepth: 0,
        agentPreset: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        cwd: '/work/project',
        attachments: [fileId],
      },
      {
        sessionId: 'child-1',
        parentSessionId: 'session-root',
        origin: 'subagent',
        delegationDepth: 1,
        agentPreset: 'worker',
        createdAt: '2026-01-01T00:01:00.000Z',
        cwd: '/work/project',
        attachments: [imgId],
      },
    ],
    attachments: [
      { attachmentId: fileId, sha256: sha256(fileBytes), bytes: fileBytes.length, name: 'report.txt', kind: 'file' },
      { attachmentId: imgId, sha256: sha256(imgBytes), bytes: imgBytes.length, name: null, kind: 'image' },
    ],
    createdAt: '2026-01-02T00:00:00.000Z',
    baseRevision: 2,
  }
  const sessions = [
    { sessionId: 'session-root', events: rootEvents },
    { sessionId: 'child-1', events: childEvents },
  ]
  return { manifest, sessions, fileBytes, imgBytes, fileId, imgId }
}

function writeFixture(dir, fixture, extra) {
  return writeBundle(dir, {
    manifest: structuredClone(fixture.manifest),
    sessions: structuredClone(fixture.sessions),
    attachmentsData: new Map([
      [fixture.fileId, { buffer: fixture.fileBytes }],
      [fixture.imgId, extra?.imgSource ?? { buffer: fixture.imgBytes }],
    ]),
  })
}

async function editManifest(dir, mutate) {
  const file = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  mutate(manifest)
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
}

test('hashEvent is canonical: key order and undefined do not matter, content does', () => {
  const a = { seq: 0, type: 'message', data: { b: 2, a: 1, skipped: undefined }, ignorable: undefined }
  const b = { data: { a: 1, b: 2 }, type: 'message', seq: 0 }
  const c = { seq: 0, type: 'message', data: { a: 1, b: 3 } }
  assert.equal(hashEvent(a), hashEvent(b))
  assert.notEqual(hashEvent(a), hashEvent(c))
  assert.match(hashEvent(a), /^[0-9a-f]{64}$/)
  assert.equal(hashEvent({ list: [1, undefined, 3] }), hashEvent({ list: [1, null, 3] }))
})

test('writeBundle -> readBundle round trip keeps events, hashes, index and attachments', async (t) => {
  const base = tmpDir(t)
  const fixture = makeFixture()
  const imgFile = path.join(base, 'host-image.bin')
  fs.writeFileSync(imgFile, fixture.imgBytes)
  const bundleDir = path.join(base, 'bundle-out')
  const { dir, manifest } = await writeFixture(bundleDir, fixture, { imgSource: { path: imgFile } })

  assert.equal(dir, path.resolve(bundleDir))
  assert.equal(manifest.sessions[0].eventCount, 2)
  assert.equal(manifest.sessions[0].lastSeq, 1)
  assert.equal(manifest.sessions[1].eventCount, 1)
  assert.equal(manifest.sessions[1].lastSeq, 0)
  assert.match(manifest.sessions[0].eventsSha256, /^[0-9a-f]{64}$/)
  assert.match(manifest.sessions[0].indexSha256, /^[0-9a-f]{64}$/)
  assert.deepEqual(manifest.sessions[0].attachments, [fixture.fileId])
  assert.deepEqual(manifest.sessions[1].attachments, [fixture.imgId])

  // Layout: one compact JSON event per line, index offsets point at those lines.
  const eventsText = fs.readFileSync(path.join(bundleDir, 'sessions', 'session-root', 'events.jsonl'), 'utf8')
  const lines = eventsText.split('\n')
  assert.equal(lines.length, 3)
  assert.equal(lines[2], '')
  assert.ok(!lines[0].includes('\n'))
  assert.equal(JSON.parse(lines[0]).seq, 0)
  const indexLines = fs
    .readFileSync(path.join(bundleDir, 'sessions', 'session-root', 'index.jsonl'), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(indexLines.length, 2)
  assert.equal(indexLines[0].byteOffset, 0)
  assert.equal(indexLines[0].byteLength, Buffer.byteLength(lines[0]) + 1)
  assert.equal(indexLines[1].byteOffset, indexLines[0].byteLength)
  assert.equal(indexLines[0].eventHash, hashEvent(fixture.sessions[0].events[0]))
  assert.equal(sha256(eventsText), manifest.sessions[0].eventsSha256)
  assert.equal(
    sha256(fs.readFileSync(path.join(bundleDir, 'sessions', 'session-root', 'index.jsonl'))),
    manifest.sessions[0].indexSha256,
  )
  const prefix = fixture.imgId.slice('sha256:'.length, 'sha256:'.length + 2)
  assert.ok(fs.existsSync(path.join(bundleDir, 'attachments', 'objects', prefix, fixture.imgId.slice(7))))

  const decoded = await readBundle(bundleDir)
  assert.deepEqual(decoded.manifest.sessions, manifest.sessions)
  assert.deepEqual(decoded.sessions[0].events, fixture.sessions[0].events)
  assert.deepEqual(decoded.sessions[1].events, fixture.sessions[1].events)
  assert.deepEqual(decoded.sessions[0].attachments, [fixture.fileId])
  assert.equal(decoded.sessions[1].parentSessionId, 'session-root')
  assert.equal(decoded.sessions[1].origin, 'subagent')
  assert.equal(decoded.sessions[1].agentPreset, 'worker')
  const fileObject = decoded.attachmentsData.get(fixture.fileId)
  const imageObject = decoded.attachmentsData.get(fixture.imgId)
  assert.deepEqual(fs.readFileSync(fileObject.path), fixture.fileBytes)
  assert.deepEqual(fs.readFileSync(imageObject.path), fixture.imgBytes)

  // Re-writing the decoded bundle reproduces the same content digest and hashes.
  const secondDir = path.join(base, 'bundle-copy')
  const second = await writeBundle(secondDir, decoded)
  assert.equal(bundleContentDigest({ manifest: second.manifest, sessions: decoded.sessions }), bundleContentDigest(decoded))
  const again = await readBundle(secondDir)
  assert.equal(again.manifest.sessions[0].eventsSha256, manifest.sessions[0].eventsSha256)
  assert.equal(bundleContentDigest(again), bundleContentDigest(decoded))
})

test('normalizeBundle derives attachments from events when manifest.attachments is absent', () => {
  const fixture = makeFixture()
  const manifest = structuredClone(fixture.manifest)
  delete manifest.attachments
  for (const entry of manifest.sessions) delete entry.attachments
  const normalized = normalizeBundle({ manifest, sessions: structuredClone(fixture.sessions) })
  assert.equal(normalized.manifest.attachments.length, 2)
  const byId = new Map(normalized.manifest.attachments.map((item) => [item.attachmentId, item]))
  assert.equal(byId.get(fixture.fileId).kind, 'file')
  assert.equal(byId.get(fixture.fileId).name, 'report.txt')
  assert.equal(byId.get(fixture.imgId).kind, 'image')
  assert.deepEqual(normalized.manifest.sessions[0].attachments, [fixture.fileId])
  assert.deepEqual(normalized.manifest.sessions[1].attachments, [fixture.imgId])
})

test('tampered event content is rejected (file hash and per-event hash)', async (t) => {
  const base = tmpDir(t)
  const fixture = makeFixture()
  const bundleA = path.join(base, 'bundle-a')
  await writeFixture(bundleA, fixture)
  const eventsFile = path.join(bundleA, 'sessions', 'session-root', 'events.jsonl')
  const original = fs.readFileSync(eventsFile, 'utf8')
  const tampered = original.replace('second', 'SECOND')
  assert.notEqual(tampered, original)
  fs.writeFileSync(eventsFile, tampered)

  await assert.rejects(readBundle(bundleA), (error) => error.code === 'EVENTS_HASH_MISMATCH')

  // Make the whole-file hash pass again; the per-event hash still catches it.
  const bundleB = path.join(base, 'bundle-b')
  await writeFixture(bundleB, fixture)
  const eventsFileB = path.join(bundleB, 'sessions', 'session-root', 'events.jsonl')
  const tamperedB = fs.readFileSync(eventsFileB, 'utf8').replace('second', 'SECOND')
  fs.writeFileSync(eventsFileB, tamperedB)
  await editManifest(bundleB, (manifest) => {
    manifest.sessions[0].eventsSha256 = sha256(tamperedB)
  })
  await assert.rejects(readBundle(bundleB), (error) => error.code === 'EVENT_HASH_MISMATCH')
})

test('seq gaps and event count mismatches are rejected', async (t) => {
  const fixture = makeFixture()
  const base = tmpDir(t)

  // Writer refuses non-contiguous seq outright.
  const badEvents = [msg(0, 'a'), msg(2, 'c')]
  await assert.rejects(
    writeBundle(path.join(base, 'gap'), {
      manifest: { ...structuredClone(fixture.manifest), attachments: [] },
      sessions: [
        { sessionId: 'session-root', events: badEvents },
        { sessionId: 'child-1', events: [] },
      ],
    }),
    (error) => error.code === 'EVENT_SEQ_MISMATCH',
  )
  assert.equal(fs.existsSync(path.join(base, 'gap')), false)

  // On disk: replace root events with a seq gap and re-hash the whole file.
  const bundleDir = path.join(base, 'bundle')
  await writeFixture(bundleDir, fixture)
  const eventsFile = path.join(bundleDir, 'sessions', 'session-root', 'events.jsonl')
  const lines = fs.readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean)
  const gapped = JSON.parse(lines[1])
  gapped.seq = 5
  const newText = `${lines[0]}\n${JSON.stringify(gapped)}\n`
  fs.writeFileSync(eventsFile, newText)
  await editManifest(bundleDir, (manifest) => {
    manifest.sessions[0].eventsSha256 = sha256(newText)
  })
  await assert.rejects(readBundle(bundleDir), (error) => error.code === 'EVENT_SEQ_MISMATCH')

  // eventCount mismatch in manifest is caught before parsing events.
  const bundleC = path.join(base, 'bundle-c')
  await writeFixture(bundleC, fixture)
  await editManifest(bundleC, (manifest) => {
    manifest.sessions[0].eventCount = 5
  })
  await assert.rejects(readBundle(bundleC), (error) => error.code === 'EVENT_COUNT_MISMATCH')
})

test('tampered, missing or mis-sized attachments are rejected', async (t) => {
  const base = tmpDir(t)
  const fixture = makeFixture()
  const digestHex = fixture.imgId.slice('sha256:'.length)
  const objectRel = ['attachments', 'objects', digestHex.slice(0, 2), digestHex]

  const cases = [
    {
      name: 'content',
      mutate: (objectFile) => {
        const bytes = Buffer.from(fs.readFileSync(objectFile))
        bytes[0] ^= 0xff
        fs.writeFileSync(objectFile, bytes)
      },
      code: 'ATTACHMENT_HASH_MISMATCH',
    },
    { name: 'size', mutate: (objectFile) => fs.appendFileSync(objectFile, 'xx'), code: 'ATTACHMENT_SIZE_MISMATCH' },
    { name: 'missing', mutate: (objectFile) => fs.rmSync(objectFile), code: 'ATTACHMENT_MISSING' },
  ]
  for (const item of cases) {
    const bundleDir = path.join(base, item.name)
    await writeFixture(bundleDir, fixture)
    item.mutate(path.join(bundleDir, ...objectRel))
    await assert.rejects(readBundle(bundleDir), (error) => error.code === item.code, item.name)
  }

  // Manifest digest tampering (sha256 no longer matches attachmentId).
  const bundleManifest = path.join(base, 'manifest-tamper')
  await writeFixture(bundleManifest, fixture)
  await editManifest(bundleManifest, (manifest) => {
    manifest.attachments[1].sha256 = '0'.repeat(64)
  })
  await assert.rejects(readBundle(bundleManifest), (error) => error.code === 'INVALID_MANIFEST')
})

test('manifest schema, format and session ids are validated; path escapes are refused', async (t) => {
  const base = tmpDir(t)
  const fixture = makeFixture()

  const schemaDir = path.join(base, 'schema')
  await writeFixture(schemaDir, fixture)
  await editManifest(schemaDir, (manifest) => {
    manifest.schema = 'something-else/v9'
  })
  await assert.rejects(readBundle(schemaDir), (error) => error.code === 'UNSUPPORTED_BUNDLE_SCHEMA')

  const formatDir = path.join(base, 'format')
  await writeFixture(formatDir, fixture)
  await editManifest(formatDir, (manifest) => {
    manifest.sessionFormat = 3
  })
  await assert.rejects(readBundle(formatDir), (error) => error.code === 'UNSUPPORTED_SESSION_FORMAT')

  const idDir = path.join(base, 'id')
  await writeFixture(idDir, fixture)
  await editManifest(idDir, (manifest) => {
    manifest.sessions[1].sessionId = '../escape'
  })
  await assert.rejects(readBundle(idDir), (error) => error.code === 'INVALID_SESSION_ID')

  // Writing with a traversal sessionId fails before touching disk.
  await assert.rejects(
    writeBundle(path.join(base, 'escape'), {
      manifest: {
        ...structuredClone(fixture.manifest),
        rootSessionId: '../outside',
        sessions: [{ ...fixture.manifest.sessions[0], sessionId: '../outside', parentSessionId: null, attachments: [] }],
        attachments: [],
      },
      sessions: [{ sessionId: '../outside', events: structuredClone(fixture.sessions[0].events) }],
    }),
    (error) => error.code === 'INVALID_SESSION_ID',
  )
  assert.equal(fs.existsSync(path.join(base, 'escape')), false)
  assert.equal(fs.existsSync(path.join(base, 'outside')), false)

  // Manifest missing / invalid JSON.
  const missingDir = path.join(base, 'missing-manifest')
  fs.mkdirSync(missingDir)
  await assert.rejects(readBundle(missingDir), (error) => error.code === 'MANIFEST_MISSING')
  fs.writeFileSync(path.join(missingDir, 'manifest.json'), '{not json')
  await assert.rejects(readBundle(missingDir), (error) => error.code === 'MANIFEST_INVALID')
})

test('writeBundle refuses missing or mismatched attachment sources without leaving a partial bundle', async (t) => {
  const base = tmpDir(t)
  const fixture = makeFixture()
  const manifest = structuredClone(fixture.manifest)
  const sessions = structuredClone(fixture.sessions)

  await assert.rejects(
    writeBundle(path.join(base, 'missing-source'), { manifest, sessions, attachmentsData: new Map([[fixture.fileId, { buffer: fixture.fileBytes }]]) }),
    (error) => error.code === 'ATTACHMENT_MISSING' && error.missing.includes(fixture.imgId),
  )
  assert.equal(fs.existsSync(path.join(base, 'missing-source')), false)

  const wrongBytes = Buffer.alloc(fixture.imgBytes.length, 0x21)
  await assert.rejects(
    writeBundle(path.join(base, 'bad-source'), {
      manifest,
      sessions,
      attachmentsData: new Map([
        [fixture.fileId, { buffer: fixture.fileBytes }],
        [fixture.imgId, { buffer: wrongBytes }],
      ]),
    }),
    (error) => error.code === 'ATTACHMENT_HASH_MISMATCH',
  )
  assert.equal(fs.existsSync(path.join(base, 'bad-source')), false)
  assert.deepEqual(fs.readdirSync(base).filter((name) => name.startsWith('.tmp-bundle-')), [])

  // Existing destination is never overwritten.
  const existing = path.join(base, 'existing')
  await writeFixture(existing, fixture)
  await assert.rejects(writeFixture(existing, fixture), (error) => error.code === 'BUNDLE_DEST_EXISTS')
})

test('larger attachments and events go through the path/streaming code path and stay verifiable', async (t) => {
  const base = tmpDir(t)
  const bigBytes = crypto.randomBytes(2 * 1024 * 1024)
  const bigSha = sha256(bigBytes)
  const bigId = `sha256:${bigSha}`
  const sourceFile = path.join(base, 'big-source.bin')
  fs.writeFileSync(sourceFile, bigBytes)
  const bigText = 'x'.repeat(200 * 1024)
  const manifest = {
    schema: 'kyoki.session-bundle/v1',
    bundleId: 'big-bundle',
    sourceDeviceId: 'device-a',
    revision: 1,
    appVersion: '0.3.0',
    dshVersion: '0.3.0-rc.4',
    sessionFormat: 4,
    rootSessionId: 'session-root',
    sourceProjectKey: null,
    sourceRootCwd: null,
    sessions: [
      {
        sessionId: 'session-root',
        parentSessionId: null,
        origin: null,
        delegationDepth: 0,
        agentPreset: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        cwd: null,
        attachments: [bigId],
      },
    ],
    attachments: [{ attachmentId: bigId, sha256: bigSha, bytes: bigBytes.length, name: 'big.bin', kind: 'file' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    baseRevision: 0,
  }
  const events = [
    {
      type: 'message',
      seq: 0,
      time: 1700000000000,
      data: { text: bigText, blocks: [{ type: 'file', attachment: { attachmentId: bigId, bytes: bigBytes.length, name: 'big.bin' } }] },
    },
  ]
  const bundleDir = path.join(base, 'big-bundle')
  // Source is a host file path, not a buffer: writeBundle streams it with copyFile.
  await writeBundle(bundleDir, { manifest, sessions: [{ sessionId: 'session-root', events }], attachmentsData: new Map([[bigId, { path: sourceFile }]]) })
  const decoded = await readBundle(bundleDir)
  assert.equal(decoded.sessions[0].events[0].data.text.length, bigText.length)
  const objectPath = decoded.attachmentsData.get(bigId).path
  assert.equal(fs.statSync(objectPath).size, bigBytes.length)
  assert.equal(sha256(fs.readFileSync(objectPath)), bigSha)

  // Wrong content of the same large size is caught after the streamed copy.
  const wrongFile = path.join(base, 'wrong-source.bin')
  fs.writeFileSync(wrongFile, Buffer.alloc(bigBytes.length, 0x5a))
  await assert.rejects(
    writeBundle(path.join(base, 'big-bad'), { manifest, sessions: [{ sessionId: 'session-root', events }], attachmentsData: new Map([[bigId, { path: wrongFile }]]) }),
    (error) => error.code === 'ATTACHMENT_HASH_MISMATCH',
  )
  assert.equal(fs.existsSync(path.join(base, 'big-bad')), false)
})

test('assertBundleIntegrity rejects in-memory events edited behind the manifest hashes', () => {
  const fixture = makeFixture()
  const bundle = { manifest: structuredClone(fixture.manifest), sessions: structuredClone(fixture.sessions) }
  const { manifest: normalized, sessions } = normalizeBundle(structuredClone(bundle))
  assert.doesNotThrow(() => assertBundleIntegrity({ manifest: normalized, sessions }))
  const tampered = structuredClone(sessions)
  tampered[0].events[1].data.text = 'edited'
  assert.throws(
    () => assertBundleIntegrity({ manifest: normalized, sessions: tampered }),
    (error) => error.code === 'EVENTS_HASH_MISMATCH',
  )
})
