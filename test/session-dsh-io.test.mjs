import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readBundle } from '../src/session-sync/bundle.js'
import { collectSessionGraph, exportRootToBundle } from '../src/session-sync/dsh-io.js'
import { importBundle, readArchived } from '../src/session-sync/archive.js'

function tmpDir(t, prefix = 'kyoki-sess-dshio-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
const clone = (value) => JSON.parse(JSON.stringify(value))

const fileBytes = Buffer.from('report body for export')
const imgBytes = Buffer.from('image body for export 0123456789')
const fileId = `sha256:${sha256(fileBytes)}`
const imgId = `sha256:${sha256(imgBytes)}`

function makeSources() {
  const rootEvents = [
    {
      type: 'message',
      seq: 0,
      time: 1700000000000,
      data: { text: 'root-0', blocks: [{ type: 'file', attachment: { attachmentId: fileId, bytes: fileBytes.length, name: 'report.pdf' } }] },
    },
    { type: 'message', seq: 1, time: 1700000001000, data: { text: 'root-1' } },
  ]
  const childEvents = [
    {
      type: 'message',
      seq: 0,
      time: 1700000002000,
      data: { blocks: [{ type: 'image', attachment: { attachmentId: imgId, bytes: imgBytes.length, mediaType: 'image/png', width: 64, height: 64 } }] },
    },
    { type: 'tool', seq: 1, time: 1700000003000, data: { name: 'read', result: 'ok' } },
  ]
  const grandEvents = [{ type: 'message', seq: 0, time: 1700000004000, data: { text: 'grand-0' } }]
  const otherEvents = [{ type: 'message', seq: 0, time: 1700000005000, data: { text: 'other' } }]
  return new Map([
    [
      'session-root',
      {
        header: { version: 4, id: 'session-root', createdAt: '2026-01-01T00:00:00.000Z', cwd: '/work/proj', parentSession: null, isSeeded: false, origin: null, delegationDepth: 0, agentPreset: 'main' },
        events: rootEvents,
      },
    ],
    [
      'session-child',
      {
        header: { version: 4, id: 'session-child', createdAt: '2026-01-01T00:01:00.000Z', cwd: '/work/proj', parentSession: 'session-root', isSeeded: false, origin: 'subagent', delegationDepth: 1, agentPreset: 'worker' },
        events: childEvents,
      },
    ],
    [
      '11111111-2222-4333-8444-555555555555',
      {
        header: { version: 4, id: '11111111-2222-4333-8444-555555555555', createdAt: '2026-01-01T00:02:00.000Z', cwd: '/work/proj', parentSession: 'session-child', isSeeded: true, origin: 'subagent', delegationDepth: 2 },
        events: grandEvents,
      },
    ],
    [
      'session-other',
      {
        header: { version: 4, id: 'session-other', createdAt: '2026-01-01T00:03:00.000Z', cwd: '/work/other', parentSession: null, isSeeded: false },
        events: otherEvents,
      },
    ],
  ])
}

function createFakePersistence(sources, options = {}) {
  const state = {
    listCalls: 0,
    opens: [],
    reads: [],
    closes: [],
    flakyFirst: options.flakyFirst ? { ...options.flakyFirst, used: false } : null,
  }
  const persistence = {
    async list() {
      state.listCalls += 1
      options.onList?.(state.listCalls, sources)
      return [...sources.values()].map(({ header, events }) => ({ header: clone(header), revision: 1, eventCount: events.length }))
    },
    async open(id, mode) {
      assert.equal(mode, 'read')
      state.opens.push(id)
      const source = sources.get(id)
      if (!source) throw new Error(`no such session: ${id}`)
      return {
        header: clone(source.header),
        inheritedEventCount: 0,
        async read(fromSeq) {
          state.reads.push({ id, fromSeq })
          if (state.flakyFirst && state.flakyFirst.id === id && !state.flakyFirst.used) {
            state.flakyFirst.used = true
            const partial = source.events.slice(0, state.flakyFirst.keep).map(clone)
            return { events: partial, eventState: { lastSeq: partial.length - 1 } }
          }
          return { events: source.events.map(clone), eventState: { lastSeq: source.events.length - 1 } }
        },
        async close() {
          state.closes.push(id)
        },
      }
    },
  }
  return { persistence, state }
}

function createFakeAttachments(hostFiles, { throwFor = new Set() } = {}) {
  const calls = []
  const resolve = (kind) => (ref) => {
    calls.push({ kind, ref })
    if (throwFor.has(ref.attachmentId)) throw new Error(`resolver failure for ${ref.attachmentId}`)
    return hostFiles.get(ref.attachmentId) ?? null
  }
  return {
    calls,
    service: { imageHostPath: resolve('image'), fileHostPath: resolve('file') },
  }
}

function setupHost(t) {
  const base = tmpDir(t)
  const hostDir = path.join(base, 'host-files')
  fs.mkdirSync(hostDir, { recursive: true })
  const fileHost = path.join(hostDir, 'report-host.bin')
  const imgHost = path.join(hostDir, 'image-host.bin')
  fs.writeFileSync(fileHost, fileBytes)
  fs.writeFileSync(imgHost, imgBytes)
  const hostFiles = new Map([
    [fileId, fileHost],
    [imgId, imgHost],
  ])
  return { base, hostDir, hostFiles }
}

function exportArgs(fake, host, overrides = {}) {
  return {
    persistence: fake.persistence,
    attachments: host.attachments,
    rootId: 'session-root',
    destDir: path.join(host.base, 'out', 'bundle-1'),
    sourceDeviceId: 'device-local',
    sourceProjectKey: 'proj',
    sourceRootCwd: '/work/proj',
    dshVersion: '0.3.0-rc.4',
    appVersion: '0.3.0',
    includeAttachments: true,
    settleMs: 0,
    now: '2026-05-01T00:00:00.000Z',
    ...overrides,
  }
}

test('collectSessionGraph returns the root and all descendants with read-only handles closed', async () => {
  const sources = makeSources()
  const { persistence, state } = createFakePersistence(sources)
  const graph = await collectSessionGraph(persistence, 'session-root')
  assert.equal(graph.rootId, 'session-root')
  assert.deepEqual(graph.sessions.map((session) => session.header.id), ['session-root', 'session-child', '11111111-2222-4333-8444-555555555555'])
  assert.deepEqual(graph.sessions[0].events, sources.get('session-root').events)
  assert.deepEqual(graph.sessions[1].events, sources.get('session-child').events)
  assert.deepEqual(graph.sessions[2].events, sources.get('11111111-2222-4333-8444-555555555555').events)
  assert.equal(graph.sessions[1].header.parentSession, 'session-root')
  assert.equal(graph.sessions[1].header.origin, 'subagent')
  assert.equal(graph.sessions[2].header.parentSession, 'session-child')
  assert.equal(graph.sessions[2].header.cwd, '/work/proj')
  assert.deepEqual(state.opens, ['session-root', 'session-child', '11111111-2222-4333-8444-555555555555'])
  assert.deepEqual(state.closes, ['session-root', 'session-child', '11111111-2222-4333-8444-555555555555'])
  assert.equal(state.reads.length, 3)
  assert.ok(state.reads.every((entry) => entry.fromSeq === 0))

  // Starting at a subtree root collects only that subtree.
  const subGraph = await collectSessionGraph(persistence, 'session-child')
  assert.deepEqual(subGraph.sessions.map((session) => session.header.id), ['session-child', '11111111-2222-4333-8444-555555555555'])

  await assert.rejects(collectSessionGraph(persistence, 'session-nope'), (error) => error.code === 'SESSION_NOT_FOUND')
  await assert.rejects(collectSessionGraph(null, 'session-root'), (error) => error.code === 'PERSISTENCE_UNAVAILABLE')
})

test('exportRootToBundle exports root + descendants + referenced attachments into a verified bundle', async (t) => {
  const host = setupHost(t)
  const sources = makeSources()
  const fake = createFakePersistence(sources)
  const attachments = createFakeAttachments(host.hostFiles)
  host.attachments = attachments.service
  const args = exportArgs(fake, host, { liveIds: new Set(['session-other']) })

  const result = await exportRootToBundle(args)
  assert.equal(result.bundleDir, path.resolve(args.destDir))
  const manifest = result.manifest
  assert.equal(manifest.schema, 'kyoki.session-bundle/v1')
  assert.equal(manifest.sessionFormat, 4)
  assert.equal(manifest.rootSessionId, 'session-root')
  assert.equal(manifest.sourceDeviceId, 'device-local')
  assert.equal(manifest.sourceProjectKey, 'proj')
  assert.equal(manifest.sourceRootCwd, '/work/proj')
  assert.equal(manifest.dshVersion, '0.3.0-rc.4')
  assert.equal(manifest.appVersion, '0.3.0')
  assert.equal(manifest.createdAt, '2026-05-01T00:00:00.000Z')
  assert.equal(manifest.revision, 1)
  assert.equal(typeof manifest.bundleId, 'string')
  assert.ok(manifest.bundleId.length > 0)

  assert.deepEqual(manifest.sessions.map((entry) => entry.sessionId), ['session-root', 'session-child', '11111111-2222-4333-8444-555555555555'])
  const [rootEntry, childEntry, grandEntry] = manifest.sessions
  assert.equal(rootEntry.parentSessionId, null)
  assert.equal(rootEntry.origin, null)
  assert.equal(rootEntry.delegationDepth, 0)
  assert.equal(rootEntry.agentPreset, 'main')
  assert.equal(rootEntry.createdAt, '2026-01-01T00:00:00.000Z')
  assert.equal(rootEntry.cwd, '/work/proj')
  assert.equal(rootEntry.eventCount, 2)
  assert.equal(rootEntry.lastSeq, 1)
  assert.deepEqual(rootEntry.attachments, [fileId])
  assert.equal(childEntry.parentSessionId, 'session-root')
  assert.equal(childEntry.origin, 'subagent')
  assert.equal(childEntry.delegationDepth, 1)
  assert.equal(childEntry.agentPreset, 'worker')
  assert.equal(childEntry.eventCount, 2)
  assert.equal(childEntry.lastSeq, 1)
  assert.deepEqual(childEntry.attachments, [imgId])
  assert.equal(grandEntry.parentSessionId, 'session-child')
  assert.equal(grandEntry.delegationDepth, 2)
  assert.equal(grandEntry.agentPreset, null)
  assert.equal(grandEntry.eventCount, 1)
  assert.equal(grandEntry.lastSeq, 0)
  assert.deepEqual(grandEntry.attachments, [])

  assert.equal(manifest.attachments.length, 2)
  const fileMeta = manifest.attachments.find((item) => item.attachmentId === fileId)
  const imgMeta = manifest.attachments.find((item) => item.attachmentId === imgId)
  assert.deepEqual(fileMeta, { attachmentId: fileId, sha256: sha256(fileBytes), bytes: fileBytes.length, name: 'report.pdf', kind: 'file' })
  assert.deepEqual(imgMeta, { attachmentId: imgId, sha256: sha256(imgBytes), bytes: imgBytes.length, name: null, kind: 'image' })

  // Resolvers were called with the attachment block objects, by kind.
  assert.ok(attachments.calls.some((call) => call.kind === 'file' && call.ref.attachmentId === fileId && call.ref.name === 'report.pdf'))
  assert.ok(attachments.calls.some((call) => call.kind === 'image' && call.ref.attachmentId === imgId && call.ref.mediaType === 'image/png'))

  // Two consistent reads: 2 list calls, 3 opens + 3 closes per read.
  assert.equal(fake.state.listCalls, 2)
  assert.equal(fake.state.opens.length, 6)
  assert.equal(fake.state.closes.length, 6)

  // The written bundle verifies independently and carries the untouched events.
  const decoded = await readBundle(args.destDir)
  assert.deepEqual(decoded.manifest.sessions, manifest.sessions)
  assert.deepEqual(decoded.sessions[0].events, sources.get('session-root').events)
  assert.deepEqual(decoded.sessions[1].events, sources.get('session-child').events)
  assert.deepEqual(decoded.sessions[2].events, sources.get('11111111-2222-4333-8444-555555555555').events)
  assert.equal(fs.statSync(decoded.attachmentsData.get(fileId).path).size, fileBytes.length)
  assert.equal(fs.statSync(decoded.attachmentsData.get(imgId).path).size, imgBytes.length)
  assert.deepEqual(fs.readFileSync(decoded.attachmentsData.get(fileId).path), fileBytes)
  assert.deepEqual(fs.readFileSync(decoded.attachmentsData.get(imgId).path), imgBytes)
  assert.deepEqual(fs.readdirSync(path.dirname(args.destDir)).filter((name) => name.startsWith('.tmp-bundle-')), [])

  // The exported bundle feeds the archive directly.
  const archiveRoot = path.join(host.base, 'archive')
  const imported = await importBundle(archiveRoot, decoded, { deviceId: 'device-local', now: '2026-05-02T00:00:00.000Z' })
  assert.equal(imported.result, 'imported')
  const archived = await readArchived(archiveRoot, 'session-root')
  assert.deepEqual(archived.sessions[0].events, sources.get('session-root').events)
})

test('exportRootToBundle refuses active sessions (root or descendant) with SESSION_ACTIVE', async (t) => {
  const host = setupHost(t)
  for (const [label, liveIds, sessionId] of [
    ['descendant set', new Set(['11111111-2222-4333-8444-555555555555']), '11111111-2222-4333-8444-555555555555'],
    ['root array', ['session-root'], 'session-root'],
    ['child set', new Set(['session-child']), 'session-child'],
  ]) {
    const fake = createFakePersistence(makeSources())
    const attachments = createFakeAttachments(host.hostFiles)
    host.attachments = attachments.service
    const destDir = path.join(host.base, `out-${label.replace(/\s+/g, '-')}`, 'bundle')
    await assert.rejects(
      exportRootToBundle(exportArgs(fake, host, { destDir, liveIds })),
      (error) => error.code === 'SESSION_ACTIVE' && error.sessionId === sessionId,
      label,
    )
    assert.equal(fs.existsSync(destDir), false, label)
    assert.equal(fs.existsSync(path.dirname(destDir)), false, label)
  }
})

test('exportRootToBundle refuses when the two reads disagree (SESSION_NOT_QUIESCENT)', async (t) => {
  const host = setupHost(t)

  // First read returns fewer events for the root.
  const flaky = createFakePersistence(makeSources(), { flakyFirst: { id: 'session-root', keep: 1 } })
  host.attachments = createFakeAttachments(host.hostFiles).service
  const destA = path.join(host.base, 'out-flaky', 'bundle')
  await assert.rejects(
    exportRootToBundle(exportArgs(flaky, host, { destDir: destA })),
    (error) => error.code === 'SESSION_NOT_QUIESCENT',
  )
  assert.equal(fs.existsSync(destA), false)
  assert.equal(fs.existsSync(path.dirname(destA)), false)

  // A new descendant appears between the two reads.
  const sources = makeSources()
  const growing = createFakePersistence(sources, {
    onList(call) {
      if (call === 2) {
        sources.set('session-late', {
          header: { version: 4, id: 'session-late', createdAt: '2026-01-01T00:09:00.000Z', cwd: '/work/proj', parentSession: 'session-root' },
          events: [{ type: 'message', seq: 0, time: 1700000009000, data: { text: 'late' } }],
        })
      }
    },
  })
  host.attachments = createFakeAttachments(host.hostFiles).service
  const destB = path.join(host.base, 'out-growing', 'bundle')
  await assert.rejects(
    exportRootToBundle(exportArgs(growing, host, { destDir: destB })),
    (error) => error.code === 'SESSION_NOT_QUIESCENT',
  )
  assert.equal(fs.existsSync(destB), false)
})

test('exportRootToBundle throws ATTACHMENT_MISSING with missing ids and leaves no partial output', async (t) => {
  const host = setupHost(t)
  const hostFiles = new Map(host.hostFiles)
  hostFiles.delete(imgId)

  const fake = createFakePersistence(makeSources())
  host.attachments = createFakeAttachments(hostFiles).service
  const destA = path.join(host.base, 'out-missing', 'bundle')
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { destDir: destA })),
    (error) => error.code === 'ATTACHMENT_MISSING' && error.missing.length === 1 && error.missing[0] === imgId,
  )
  assert.equal(fs.existsSync(destA), false)
  assert.equal(fs.existsSync(path.dirname(destA)), false)

  // A resolver that throws is treated as missing, not as a crash.
  const fake2 = createFakePersistence(makeSources())
  host.attachments = createFakeAttachments(host.hostFiles, { throwFor: new Set([imgId]) }).service
  const destB = path.join(host.base, 'out-throwing', 'bundle')
  await assert.rejects(
    exportRootToBundle(exportArgs(fake2, host, { destDir: destB })),
    (error) => error.code === 'ATTACHMENT_MISSING' && error.missing.length === 1 && error.missing[0] === imgId,
  )
  assert.equal(fs.existsSync(destB), false)
})

test('includeAttachments=false exports an events-only bundle without resolving host paths', async (t) => {
  const host = setupHost(t)
  const fake = createFakePersistence(makeSources())
  const attachments = createFakeAttachments(host.hostFiles, { throwFor: new Set([fileId, imgId]) })
  host.attachments = attachments.service
  const destDir = path.join(host.base, 'out-text-only', 'bundle')
  const result = await exportRootToBundle(exportArgs(fake, host, { destDir, includeAttachments: false }))
  assert.deepEqual(result.manifest.attachments, [])
  assert.ok(result.manifest.sessions.every((entry) => Array.isArray(entry.attachments) && entry.attachments.length === 0))
  assert.equal(attachments.calls.length, 0)

  const decoded = await readBundle(destDir)
  assert.deepEqual(decoded.sessions[0].events, makeSources().get('session-root').events)
  assert.equal(decoded.attachmentsData.size, 0)
})

test('exportRootToBundle validates destination, root and services', async (t) => {
  const host = setupHost(t)
  const fake = createFakePersistence(makeSources())
  host.attachments = createFakeAttachments(host.hostFiles).service

  const existing = path.join(host.base, 'already-there')
  fs.mkdirSync(existing, { recursive: true })
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { destDir: existing })),
    (error) => error.code === 'BUNDLE_DEST_EXISTS',
  )
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { rootId: 'session-unknown' })),
    (error) => error.code === 'SESSION_NOT_FOUND',
  )
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { persistence: null })),
    (error) => error.code === 'PERSISTENCE_UNAVAILABLE',
  )
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { destDir: '' })),
    (error) => error.code === 'INVALID_DESTINATION',
  )
  await assert.rejects(
    exportRootToBundle(exportArgs(fake, host, { rootId: '../escape' })),
    (error) => error.code === 'INVALID_SESSION_ID',
  )
})
