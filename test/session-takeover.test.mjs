import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { normalizeBundle } from '../src/session-sync/bundle.js'
import { importBundle, listArchived, readArchived, takeoverArchived } from '../src/session-sync/archive.js'
import { takeoverFromDsh } from '../src/session-sync/dsh-io.js'

function tmpDir(t, prefix = 'kyoki-sess-takeover-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeBundle(spec, { bundleId = 'bundle-1', revision = 1 } = {}) {
  const manifest = {
    schema: 'kyoki.session-bundle/v1',
    bundleId,
    sourceDeviceId: 'device-remote',
    revision,
    appVersion: '0.3.0',
    dshVersion: '0.3.0-rc.4',
    sessionFormat: 4,
    rootSessionId: 'session-root',
    sourceProjectKey: 'proj',
    sourceRootCwd: '/old/cwd',
    sessions: spec.map((session) => ({
      sessionId: session.sessionId,
      parentSessionId: session.parentSessionId ?? null,
      origin: session.origin ?? null,
      delegationDepth: session.delegationDepth ?? 0,
      agentPreset: session.agentPreset ?? null,
      createdAt: session.createdAt ?? '2026-01-01T00:00:00.000Z',
      cwd: session.cwd ?? '/old/cwd',
    })),
    attachments: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    baseRevision: 0,
  }
  const normalized = normalizeBundle({ manifest, sessions: spec.map((session) => ({ sessionId: session.sessionId, events: session.events })) })
  return { manifest: normalized.manifest, sessions: normalized.sessions, attachmentsData: new Map() }
}

const rootEvents = [
  { type: 'message', seq: 0, time: 1700000000000, data: { text: 'root-0', nested: { a: [1, 2, 3] } } },
  { type: 'user', seq: 1, time: 1700000000500, data: { text: 'root-1' }, ignorable: true },
]
const childEvents = [{ type: 'message', seq: 0, time: 1700000001000, data: { text: 'child-0' } }]

function canonicalBundle() {
  return makeBundle(
    [
      { sessionId: 'session-root', agentPreset: 'researcher', cwd: '/old/cwd', events: rootEvents },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, events: childEvents },
    ],
    { bundleId: 'canonical', revision: 1 },
  )
}

function branchBundle() {
  return makeBundle(
    [
      { sessionId: 'session-root', agentPreset: 'researcher', cwd: '/old/cwd', events: [rootEvents[0], { type: 'message', seq: 1, time: 1700000009999, data: { text: 'BRANCH-ONLY' } }] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, events: childEvents },
    ],
    { bundleId: 'branch', revision: 2 },
  )
}

function fakeSessionData({ failCreate = false, failFlush = false, twoArg = false, onCall } = {}) {
  const calls = []
  const handle = {
    flushed: 0,
    closed: 0,
    async flush() {
      handle.flushed += 1
      calls.push('flush')
      if (failFlush) throw new Error('flush failed')
    },
    async close() {
      handle.closed += 1
      calls.push('close')
    },
  }
  const sessionData = {
    async create(...args) {
      if (twoArg) {
        if (args.length > 2) throw new TypeError('expected 2 arguments')
        calls.push({ kind: 'create', id: args[0], options: args[1] })
        onCall?.(calls)
        return undefined
      }
      calls.push({ kind: 'create', id: args[0], meta: args[1], options: args[2] })
      onCall?.(calls)
      if (failCreate) throw new Error('disk full')
      return handle
    },
  }
  return { sessionData, calls, handle }
}

async function seededArchive(t) {
  const base = tmpDir(t)
  const archiveRoot = path.join(base, 'archive')
  await importBundle(archiveRoot, canonicalBundle(), { deviceId: 'device-local', now: '2026-02-01T00:00:00.000Z' })
  const branch = await importBundle(archiveRoot, branchBundle(), { now: '2026-02-02T00:00:00.000Z' })
  assert.equal(branch.result, 'diverged')
  return { archiveRoot, branchId: branch.branchId }
}

test('takeoverArchived creates a fresh session-uuid seeded with canonical root events and records state', async (t) => {
  const { archiveRoot, branchId } = await seededArchive(t)
  const { sessionData, calls, handle } = fakeSessionData()
  const now = '2026-03-01T00:00:00.000Z'

  const result = await takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData, now })
  assert.equal(result.ok, true)
  const newId = result.forkSessionId
  assert.match(newId, /^session-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(newId, 'session-root')

  const creates = calls.filter((call) => call.kind === 'create')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].id, newId)
  assert.deepEqual(creates[0].meta, { cwd: '/new/cwd', agentPreset: 'researcher', createdAt: Date.parse(now) })
  assert.deepEqual(Object.keys(creates[0].options), ['seed'])
  // Seed is the canonical root session's events, verbatim, not the branch.
  assert.deepEqual(creates[0].options.seed, rootEvents)
  assert.deepEqual(creates[0].options.seed, canonicalBundle().sessions.find((session) => session.sessionId === 'session-root').events)
  assert.ok(calls.some((call) => call === 'flush'))
  assert.ok(calls.some((call) => call === 'close'))
  assert.ok(calls.indexOf('flush') < calls.indexOf('close'), 'flush must run before close')
  assert.equal(handle.flushed, 1)
  assert.equal(handle.closed, 1)

  const state = JSON.parse(fs.readFileSync(path.join(archiveRoot, 'session-root', 'state.json'), 'utf8'))
  assert.deepEqual(state.takenOver, { forkSessionId: newId, at: now })
  assert.equal(state.updatedAt, now)
  // The branch is untouched and the archive stays read-only / canonical unchanged.
  assert.deepEqual(state.branches.map((branch) => branch.id), [branchId])

  const canonical = await readArchived(archiveRoot, 'session-root')
  const rootEntry = canonical.manifest.sessions.find((entry) => entry.sessionId === 'session-root')
  assert.equal(rootEntry.sessionId, 'session-root')
  assert.equal(rootEntry.cwd, '/old/cwd')
  assert.equal(rootEntry.agentPreset, 'researcher')
  assert.deepEqual(canonical.sessions[0].events, rootEvents)

  const summaries = await listArchived(archiveRoot)
  assert.deepEqual(summaries[0].takenOver, { forkSessionId: newId, at: now })

  // Second takeover is refused and does not call sessionData.create again.
  const second = await takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/other/cwd', sessionData, now: '2026-03-02T00:00:00.000Z' })
  assert.deepEqual(second, { ok: false, error: 'already taken over', forkSessionId: newId })
  assert.equal(calls.filter((call) => call.kind === 'create').length, 1)
})

test('takeoverArchived does not record takeover when create fails; a later retry succeeds', async (t) => {
  const { archiveRoot } = await seededArchive(t)
  const failing = fakeSessionData({ failCreate: true })
  await assert.rejects(
    takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData: failing.sessionData }),
    (error) => error.code === 'SESSION_CREATE_FAILED' && error.cause?.message === 'disk full',
  )
  let state = JSON.parse(fs.readFileSync(path.join(archiveRoot, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.takenOver, undefined)

  const good = fakeSessionData()
  const result = await takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData: good.sessionData, now: '2026-03-01T00:00:00.000Z' })
  assert.equal(result.ok, true)
  state = JSON.parse(fs.readFileSync(path.join(archiveRoot, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.takenOver.forkSessionId, result.forkSessionId)
  assert.equal(good.handle.closed, 1)
})

test('takeoverArchived closes the handle when flush fails and leaves state unmarked', async (t) => {
  const { archiveRoot } = await seededArchive(t)
  const failing = fakeSessionData({ failFlush: true })
  await assert.rejects(
    takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData: failing.sessionData }),
    /flush failed/,
  )
  assert.equal(failing.handle.closed, 1)
  const state = JSON.parse(fs.readFileSync(path.join(archiveRoot, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.takenOver, undefined)
})

test('takeoverArchived tolerates a two-argument create(id, options) service and undefined handles', async (t) => {
  const { archiveRoot } = await seededArchive(t)
  const fake = fakeSessionData({ twoArg: true })
  const result = await takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData: fake.sessionData, now: '2026-03-01T00:00:00.000Z' })
  assert.equal(result.ok, true)
  const creates = fake.calls.filter((call) => call.kind === 'create')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].id, result.forkSessionId)
  assert.equal(creates[0].options.cwd, '/new/cwd')
  assert.equal(creates[0].options.agentPreset, 'researcher')
  assert.equal(creates[0].options.createdAt, Date.parse('2026-03-01T00:00:00.000Z'))
  assert.deepEqual(creates[0].options.seed, rootEvents)
})

test('takeoverArchived validates inputs and unknown units', async (t) => {
  const base = tmpDir(t)
  const archiveRoot = path.join(base, 'archive')
  await assert.rejects(
    takeoverArchived(archiveRoot, 'session-root', { targetCwd: '/new/cwd', sessionData: fakeSessionData().sessionData }),
    (error) => error.code === 'ARCHIVE_NOT_FOUND',
  )
  const { archiveRoot: seeded } = await seededArchive(t)
  await assert.rejects(
    takeoverArchived(seeded, 'session-root', { targetCwd: '', sessionData: fakeSessionData().sessionData }),
    (error) => error.code === 'INVALID_CWD',
  )
  await assert.rejects(
    takeoverArchived(seeded, 'session-root', { targetCwd: '/new/cwd', sessionData: null }),
    (error) => error.code === 'SESSION_DATA_UNAVAILABLE',
  )
  await assert.rejects(
    takeoverArchived(seeded, '../escape', { targetCwd: '/new/cwd', sessionData: fakeSessionData().sessionData }),
    (error) => error.code === 'INVALID_SESSION_ID',
  )
})

test('takeoverFromDsh creates a seeded session directly through sessionData.create', async () => {
  const fake = fakeSessionData()
  const now = '2026-04-01T00:00:00.000Z'
  const result = await takeoverFromDsh({ sessionData: fake.sessionData, rootId: 'session-root', events: rootEvents, targetCwd: '/direct/cwd', now })
  assert.equal(result.ok, true)
  assert.match(result.forkSessionId, /^session-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(result.forkSessionId, 'session-root')
  const creates = fake.calls.filter((call) => call.kind === 'create')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].id, result.forkSessionId)
  assert.deepEqual(creates[0].meta, { cwd: '/direct/cwd', agentPreset: null, createdAt: Date.parse(now) })
  assert.deepEqual(creates[0].options.seed, rootEvents)
  assert.equal(fake.handle.closed, 1)
  assert.equal(fake.handle.flushed, 1)

  await assert.rejects(
    takeoverFromDsh({ sessionData: fake.sessionData, events: 'not-an-array', targetCwd: '/direct/cwd' }),
    (error) => error.code === 'INVALID_EVENTS',
  )
})
