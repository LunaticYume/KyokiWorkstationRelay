import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { normalizeBundle, readBundle } from '../src/session-sync/bundle.js'
import {
  importBundle,
  listArchived,
  readArchived,
  recoverArchive,
  resolveDivergence,
} from '../src/session-sync/archive.js'

function tmpDir(t, prefix = 'kyoki-sess-archive-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

function msg(seq, text) {
  return { type: 'message', seq, time: 1700000000000 + seq * 1000, data: { text } }
}

function makeBundle(spec, { rootId = 'session-root', bundleId = 'bundle-1', revision = 1, createdAt = '2026-01-01T00:00:00.000Z', attachmentsMeta = [], attachmentsData = new Map() } = {}) {
  const manifest = {
    schema: 'kyoki.session-bundle/v1',
    bundleId,
    sourceDeviceId: 'device-remote',
    revision,
    appVersion: '0.3.0',
    dshVersion: '0.3.0-rc.4',
    sessionFormat: 4,
    rootSessionId: rootId,
    sourceProjectKey: 'proj',
    sourceRootCwd: '/work',
    sessions: spec.map((session) => ({
      sessionId: session.sessionId,
      parentSessionId: session.parentSessionId ?? null,
      origin: session.origin ?? null,
      delegationDepth: session.delegationDepth ?? 0,
      agentPreset: session.agentPreset ?? null,
      createdAt: session.createdAt ?? '2026-01-01T00:00:00.000Z',
      cwd: session.cwd ?? '/work',
    })),
    attachments: attachmentsMeta,
    createdAt,
    baseRevision: 0,
  }
  const normalized = normalizeBundle({
    manifest,
    sessions: spec.map((session) => ({ sessionId: session.sessionId, events: session.events })),
    attachmentsData,
  })
  return { manifest: normalized.manifest, sessions: normalized.sessions, attachmentsData }
}

const att1 = Buffer.from('attachment one content')
const att2 = Buffer.from('attachment two content, different')
const id1 = `sha256:${sha256(att1)}`
const id2 = `sha256:${sha256(att2)}`
const meta1 = { attachmentId: id1, sha256: sha256(att1), bytes: att1.length, name: 'one.txt', kind: 'file' }
const meta2 = { attachmentId: id2, sha256: sha256(att2), bytes: att2.length, name: 'two.txt', kind: 'file' }

function root0() {
  return {
    type: 'message',
    seq: 0,
    time: 1700000000000,
    data: { text: 'root-0', blocks: [{ type: 'file', attachment: { attachmentId: id1, bytes: att1.length, name: 'one.txt' } }] },
  }
}

function bundleB1() {
  return makeBundle(
    [
      { sessionId: 'session-root', events: [root0(), msg(1, 'root-1')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, agentPreset: 'worker', events: [msg(0, 'child-0')] },
    ],
    { bundleId: 'bundle-b1', revision: 1, createdAt: '2026-01-01T00:00:00.000Z', attachmentsMeta: [meta1], attachmentsData: new Map([[id1, { buffer: att1 }]]) },
  )
}

function bundleB2() {
  return makeBundle(
    [
      { sessionId: 'session-root', events: [root0(), msg(1, 'root-1'), msg(2, 'root-2')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, agentPreset: 'worker', events: [msg(0, 'child-0'), msg(1, 'child-1')] },
      { sessionId: 'session-grand', parentSessionId: 'session-child', origin: 'subagent', delegationDepth: 2, events: [msg(0, 'grand-0'), msg(1, 'grand-1')] },
    ],
    {
      bundleId: 'bundle-b2',
      revision: 2,
      createdAt: '2026-01-02T00:00:00.000Z',
      attachmentsMeta: [meta1],
      // att1 is intentionally omitted: a fast-forward must reuse the archived copy.
      attachmentsData: new Map(),
    },
  )
}

function bundleDivergent(text) {
  return makeBundle(
    [
      { sessionId: 'session-root', events: [root0(), msg(1, text)] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, agentPreset: 'worker', events: [msg(0, 'child-0'), msg(1, 'child-1')] },
    ],
    { bundleId: `bundle-${text}`, revision: 3, createdAt: '2026-01-03T00:00:00.000Z', attachmentsMeta: [meta1], attachmentsData: new Map([[id1, { buffer: att1 }]]) },
  )
}

function texts(bundle, sessionId) {
  return bundle.sessions.find((session) => session.sessionId === sessionId).events.map((event) => event.data.text)
}

function backupDirs(root) {
  return fs.readdirSync(root).filter((name) => name.startsWith('backup-session-root-'))
}

test('archive: first import, noop re-import, fast-forward append, attachment carry-over and backups', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  const b1 = bundleB1()
  const b2 = bundleB2()

  const first = await importBundle(root, b1, { deviceId: 'device-local', now: '2026-02-01T00:00:00.000Z' })
  assert.deepEqual(first, { result: 'imported', rootSessionId: 'session-root', localRevision: 1 })
  const unitDir = path.join(root, 'session-root')
  const origin = JSON.parse(fs.readFileSync(path.join(unitDir, 'origin.json'), 'utf8'))
  assert.equal(origin.readOnly, true)
  assert.equal(origin.sourceDeviceId, 'device-remote')
  assert.equal(origin.importedAt, '2026-02-01T00:00:00.000Z')
  assert.equal(origin.revision, 1)
  let state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.canonical, 'main')
  assert.deepEqual(state.branches, [])
  assert.equal(state.localRevision, 1)

  const archived1 = await readArchived(root, 'session-root')
  assert.deepEqual(texts(archived1, 'session-root'), ['root-0', 'root-1'])
  assert.deepEqual(texts(archived1, 'session-child'), ['child-0'])
  assert.deepEqual(fs.readFileSync(archived1.attachmentsData.get(id1).path), att1)

  const again = await importBundle(root, bundleB1(), { deviceId: 'device-local', now: '2026-02-01T01:00:00.000Z' })
  assert.deepEqual(again, { result: 'noop', rootSessionId: 'session-root' })
  state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.localRevision, 1)
  assert.equal(state.updatedAt, '2026-02-01T00:00:00.000Z')

  const forward = await importBundle(root, b2, { deviceId: 'device-local', now: '2026-02-02T00:00:00.000Z' })
  assert.equal(forward.result, 'fast-forward')
  assert.equal(forward.rootSessionId, 'session-root')
  assert.equal(forward.localRevision, 2)
  const appended = new Map(forward.appended.map((item) => [item.sessionId, item]))
  assert.deepEqual(appended.get('session-root'), { sessionId: 'session-root', action: 'append', count: 1 })
  assert.deepEqual(appended.get('session-child'), { sessionId: 'session-child', action: 'append', count: 1 })
  assert.deepEqual(appended.get('session-grand'), { sessionId: 'session-grand', action: 'add', count: 2 })

  const archived2 = await readArchived(root, 'session-root')
  assert.deepEqual(texts(archived2, 'session-root'), ['root-0', 'root-1', 'root-2'])
  assert.deepEqual(texts(archived2, 'session-child'), ['child-0', 'child-1'])
  assert.deepEqual(texts(archived2, 'session-grand'), ['grand-0', 'grand-1'])
  // Old prefix events are byte-for-byte the same event objects.
  assert.deepEqual(archived2.sessions[0].events.slice(0, 2), b1.sessions[0].events)
  assert.equal(archived2.sessions[2].parentSessionId, 'session-child')
  assert.deepEqual(fs.readFileSync(archived2.attachmentsData.get(id1).path), att1)
  state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.localRevision, 2)
  assert.equal(state.updatedAt, '2026-02-02T00:00:00.000Z')
  assert.equal(state.canonical, 'main')
  const origin2 = JSON.parse(fs.readFileSync(path.join(unitDir, 'origin.json'), 'utf8'))
  assert.equal(origin2.readOnly, true)
  assert.equal(origin2.revision, 2)
  assert.equal(origin2.importedAt, '2026-02-01T00:00:00.000Z')

  // Previous canonical was kept as a backup and is still a valid bundle.
  const backups = backupDirs(root)
  assert.equal(backups.length, 1)
  const oldBackup = await readBundle(path.join(root, backups[0]))
  assert.deepEqual(texts(oldBackup, 'session-root'), ['root-0', 'root-1'])
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('tmp-')), [])

  // Re-importing the newer bundle is a noop now.
  assert.equal((await importBundle(root, bundleB2(), { deviceId: 'device-local' })).result, 'noop')
})

test('archive: an older same-shape remote bundle reports stale noop; a bundle missing a known session is diverged', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await importBundle(root, bundleB1(), { now: '2026-02-01T00:00:00.000Z' })
  await importBundle(root, bundleB2(), { now: '2026-02-02T00:00:00.000Z' })

  // Same sessions as canonical, but root is one event behind: stale, no regression.
  const olderSameShape = makeBundle(
    [
      { sessionId: 'session-root', events: [root0(), msg(1, 'root-1')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, agentPreset: 'worker', events: [msg(0, 'child-0'), msg(1, 'child-1')] },
      { sessionId: 'session-grand', parentSessionId: 'session-child', origin: 'subagent', delegationDepth: 2, events: [msg(0, 'grand-0'), msg(1, 'grand-1')] },
    ],
    { bundleId: 'older-same-shape', revision: 1, attachmentsMeta: [meta1], attachmentsData: new Map([[id1, { buffer: att1 }]]) },
  )
  const stale = await importBundle(root, olderSameShape, { now: '2026-02-03T00:00:00.000Z' })
  assert.deepEqual(stale, { result: 'noop', rootSessionId: 'session-root', stale: true })
  let canonical = await readArchived(root, 'session-root')
  assert.deepEqual(texts(canonical, 'session-root'), ['root-0', 'root-1', 'root-2'])
  let state = JSON.parse(fs.readFileSync(path.join(root, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.localRevision, 2)
  assert.deepEqual(state.branches, [])

  // B1 lacks the new grandchild session the archive already knows -> diverged, isolated as a branch.
  const rolledBack = await importBundle(root, bundleB1(), { now: '2026-02-03T01:00:00.000Z' })
  assert.equal(rolledBack.result, 'diverged')
  assert.ok(rolledBack.branches.some((branch) => branch.sessionId === 'session-grand' && branch.reason === 'missing-in-remote'))
  canonical = await readArchived(root, 'session-root')
  assert.deepEqual(texts(canonical, 'session-root'), ['root-0', 'root-1', 'root-2'])
  state = JSON.parse(fs.readFileSync(path.join(root, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.localRevision, 2)
  assert.equal(state.branches.length, 1)
})

test('archive: diverged bundles are stored in branches, canonical is untouched, re-import is idempotent', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await importBundle(root, bundleB1(), { now: '2026-02-01T00:00:00.000Z' })
  await importBundle(root, bundleB2(), { now: '2026-02-02T00:00:00.000Z' })

  const bDiv = bundleDivergent('root-X-DIVERGED')
  const result = await importBundle(root, bDiv, { deviceId: 'device-local', now: '2026-02-04T00:00:00.000Z' })
  assert.equal(result.result, 'diverged')
  assert.equal(result.rootSessionId, 'session-root')
  assert.match(result.branchId, /^b-[0-9a-f]{16}$/)
  assert.equal(result.existing, false)
  assert.ok(result.branches.some((branch) => branch.sessionId === 'session-root' && branch.reason === 'events-diverged' && branch.atSeq === 1))
  assert.ok(result.branches.some((branch) => branch.sessionId === 'session-grand' && branch.reason === 'missing-in-remote'))

  const unitDir = path.join(root, 'session-root')
  let state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.canonical, 'main')
  assert.equal(state.localRevision, 2)
  assert.equal(state.branches.length, 1)
  // atSeq is the earliest divergence point across the unit (the missing grandchild at seq 0).
  assert.deepEqual(state.branches[0], { id: result.branchId, fromDevice: 'device-remote', atSeq: 0, createdAt: '2026-02-04T00:00:00.000Z' })

  // Canonical stays exactly as it was.
  const canonical = await readArchived(root, 'session-root')
  assert.deepEqual(texts(canonical, 'session-root'), ['root-0', 'root-1', 'root-2'])
  assert.deepEqual(texts(canonical, 'session-child'), ['child-0', 'child-1'])
  assert.ok(canonical.sessions.some((session) => session.sessionId === 'session-grand'))

  // The branch bundle is stored under branches/<branchId>/ and is readable and verified.
  const branch = await readArchived(root, 'session-root', result.branchId)
  assert.deepEqual(texts(branch, 'session-root'), ['root-0', 'root-X-DIVERGED'])
  assert.deepEqual(texts(branch, 'session-child'), ['child-0', 'child-1'])
  assert.ok(fs.existsSync(path.join(unitDir, 'branches', result.branchId, 'manifest.json')))
  assert.deepEqual(fs.readFileSync(branch.attachmentsData.get(id1).path), att1)

  // Same content (even with a fresh bundleId/timestamp): no new branch.
  const repeated = await importBundle(root, bundleDivergent('root-X-DIVERGED'), { now: '2026-02-04T01:00:00.000Z' })
  assert.equal(repeated.result, 'diverged')
  assert.equal(repeated.branchId, result.branchId)
  assert.equal(repeated.existing, true)
  state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.branches.length, 1)
  assert.deepEqual(fs.readdirSync(path.join(unitDir, 'branches')), [result.branchId])

  // Different divergent content gets its own branch.
  const second = await importBundle(root, bundleDivergent('root-Y-OTHER'), { now: '2026-02-05T00:00:00.000Z' })
  assert.equal(second.result, 'diverged')
  assert.equal(second.existing, false)
  assert.notEqual(second.branchId, result.branchId)
  state = JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))
  assert.equal(state.branches.length, 2)
  assert.deepEqual(state.branches.map((branch) => branch.id).sort(), [result.branchId, second.branchId].sort())

  const summaries = await listArchived(root)
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].rootSessionId, 'session-root')
  assert.equal(summaries[0].canonical, 'main')
  assert.equal(summaries[0].sessionCount, 3)
  assert.equal(summaries[0].branches.length, 2)
  assert.equal(summaries[0].origin.readOnly, true)
  assert.equal(summaries[0].localRevision, 2)
})

test('archive: resolveDivergence keep-local discards a branch; use-remote promotes it with a backup', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await importBundle(root, bundleB1(), { now: '2026-02-01T00:00:00.000Z' })
  await importBundle(root, bundleB2(), { now: '2026-02-02T00:00:00.000Z' })
  const keep = await importBundle(root, bundleDivergent('root-KEEP-ME-AS-BRANCH'), { now: '2026-02-04T00:00:00.000Z' })
  const promote = await importBundle(root, bundleDivergent('root-PROMOTE'), { now: '2026-02-05T00:00:00.000Z' })
  const unitDir = path.join(root, 'session-root')
  const readState = () => JSON.parse(fs.readFileSync(path.join(unitDir, 'state.json'), 'utf8'))

  const kept = await resolveDivergence(root, 'session-root', { branchId: keep.branchId, action: 'keep-local', now: '2026-02-06T00:00:00.000Z' })
  assert.deepEqual(kept, { result: 'keep-local', rootSessionId: 'session-root', branchId: keep.branchId })
  assert.deepEqual(readState().branches.map((branch) => branch.id), [promote.branchId])
  assert.equal(fs.existsSync(path.join(unitDir, 'branches', keep.branchId)), false)
  assert.equal(fs.existsSync(path.join(unitDir, 'branches', promote.branchId)), true)
  assert.deepEqual(texts(await readArchived(root, 'session-root'), 'session-root'), ['root-0', 'root-1', 'root-2'])
  await assert.rejects(
    resolveDivergence(root, 'session-root', { branchId: keep.branchId, action: 'keep-local' }),
    (error) => error.code === 'BRANCH_NOT_FOUND',
  )

  const promoted = await resolveDivergence(root, 'session-root', { branchId: promote.branchId, action: 'use-remote', now: '2026-02-07T00:00:00.000Z' })
  assert.deepEqual(promoted, { result: 'use-remote', rootSessionId: 'session-root', branchId: promote.branchId, canonical: 'main', localRevision: 3 })
  const state = readState()
  assert.equal(state.canonical, 'main')
  assert.equal(state.localRevision, 3)
  assert.equal(state.updatedAt, '2026-02-07T00:00:00.000Z')
  assert.deepEqual(state.branches, [])
  assert.equal(state.takenOver, undefined)
  assert.equal(fs.existsSync(path.join(unitDir, 'branches', promote.branchId)), false)

  const canonical = await readArchived(root, 'session-root')
  assert.deepEqual(texts(canonical, 'session-root'), ['root-0', 'root-PROMOTE'])
  assert.deepEqual(texts(canonical, 'session-child'), ['child-0', 'child-1'])
  assert.equal(canonical.manifest.sessions.some((entry) => entry.sessionId === 'session-grand'), false)
  const origin = JSON.parse(fs.readFileSync(path.join(unitDir, 'origin.json'), 'utf8'))
  assert.equal(origin.promotedFrom, promote.branchId)
  assert.equal(origin.readOnly, true)

  // The replaced canonical (B2) is retained as a verified backup.
  const backups = backupDirs(root)
  assert.ok(backups.length >= 1)
  const backupBundles = await Promise.all(backups.map((name) => readBundle(path.join(root, name))))
  assert.ok(backupBundles.some((bundle) => texts(bundle, 'session-root').join('|') === 'root-0|root-1|root-2'))
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('tmp-')), [])

  await assert.rejects(
    resolveDivergence(root, 'session-root', { branchId: promote.branchId, action: 'explode' }),
    (error) => error.code === 'INVALID_ACTION',
  )
})

test('archive: resolveDivergence fork creates a fresh root unit with new ids, correct parents and forkedFrom', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  const forkBase = makeBundle(
    [{ sessionId: 'session-root', events: [msg(0, 'base-0'), msg(1, 'canonical-1')] }],
    { bundleId: 'fork-base', revision: 1 },
  )
  const forkDiv = makeBundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'base-0'), msg(1, 'fork-1')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', delegationDepth: 1, events: [msg(0, 'fork-child-0'), msg(1, 'fork-child-1')] },
      { sessionId: '11111111-2222-4333-8444-555555555555', parentSessionId: 'session-child', delegationDepth: 2, events: [msg(0, 'fork-bare-0')] },
    ],
    { bundleId: 'fork-diverged', revision: 2 },
  )
  const forkDiv2 = makeBundle(
    [{ sessionId: 'session-root', events: [msg(0, 'base-0'), msg(1, 'fork-2')] }],
    { bundleId: 'fork-diverged-2', revision: 2 },
  )

  await importBundle(root, forkBase, { now: '2026-03-01T00:00:00.000Z' })
  const branch1 = await importBundle(root, forkDiv, { now: '2026-03-02T00:00:00.000Z' })
  const branch2 = await importBundle(root, forkDiv2, { now: '2026-03-03T00:00:00.000Z' })
  assert.equal(branch1.result, 'diverged')
  assert.equal(branch2.result, 'diverged')

  const forked = await resolveDivergence(root, 'session-root', { branchId: branch1.branchId, action: 'fork', now: '2026-03-04T00:00:00.000Z' })
  assert.equal(forked.result, 'fork')
  assert.equal(forked.forkedFrom, 'session-root')
  assert.equal(forked.branchId, branch1.branchId)
  assert.equal(forked.localRevision, 1)
  const newRootId = forked.rootSessionId
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  assert.notEqual(newRootId, 'session-root')
  assert.ok(newRootId.startsWith('session-'))
  assert.match(newRootId.slice('session-'.length), uuidV4)

  const newBundle = await readArchived(root, newRootId)
  assert.equal(newBundle.manifest.rootSessionId, newRootId)
  assert.equal(newBundle.manifest.forkedFrom, 'session-root')
  assert.equal(newBundle.manifest.forkedFromBranchId, branch1.branchId)
  assert.equal(newBundle.manifest.bundleId !== forkDiv.manifest.bundleId, true)
  assert.equal(newBundle.manifest.sessions.length, 3)
  assert.equal(newBundle.sessions.length, 3)

  const newEntries = new Map(newBundle.manifest.sessions.map((entry) => [entry.sessionId, entry]))
  const newRootEntry = newEntries.get(newRootId)
  assert.equal(newRootEntry.parentSessionId, null)
  const childEntry = [...newEntries.values()].find((entry) => entry.parentSessionId === newRootId)
  assert.ok(childEntry, 'child session must point at the new root id')
  assert.ok(childEntry.sessionId.startsWith('session-'))
  assert.match(childEntry.sessionId.slice('session-'.length), uuidV4)
  assert.notEqual(childEntry.sessionId, 'session-child')
  const bareEntry = [...newEntries.values()].find((entry) => entry.parentSessionId === childEntry.sessionId)
  assert.ok(bareEntry, 'bare subagent session must point at the new child id')
  assert.ok(!bareEntry.sessionId.startsWith('session-'))
  assert.match(bareEntry.sessionId, uuidV4)

  const eventsOf = (id) => newBundle.sessions.find((session) => session.sessionId === id).events
  const rootTexts = eventsOf(newRootId).map((event) => event.data.text)
  assert.deepEqual(rootTexts, ['base-0', 'fork-1'])
  assert.deepEqual([...new Set(newBundle.sessions.flatMap((session) => session.events.map((event) => event.data.text)))].sort(), [
    'base-0',
    'fork-1',
    'fork-bare-0',
    'fork-child-0',
    'fork-child-1',
  ])
  // Event payloads are copied verbatim (no event-level reference rewriting).
  assert.deepEqual(eventsOf(newRootId), forkDiv.sessions.find((session) => session.sessionId === 'session-root').events)

  // The original unit still holds the untouched canonical and only the other branch.
  const original = await readArchived(root, 'session-root')
  assert.deepEqual(texts(original, 'session-root'), ['base-0', 'canonical-1'])
  const originalState = JSON.parse(fs.readFileSync(path.join(root, 'session-root', 'state.json'), 'utf8'))
  assert.deepEqual(originalState.branches.map((branch) => branch.id), [branch2.branchId])
  assert.equal(originalState.localRevision, 1)
  assert.equal(fs.existsSync(path.join(root, 'session-root', 'branches', branch1.branchId)), false)
  assert.equal(fs.existsSync(path.join(root, 'session-root', 'branches', branch2.branchId)), true)

  const summaries = await listArchived(root)
  assert.deepEqual(summaries.map((item) => item.rootSessionId).sort(), ['session-root', newRootId].sort())
  const forkSummary = summaries.find((item) => item.rootSessionId === newRootId)
  assert.equal(forkSummary.forkedFrom, 'session-root')
  assert.equal(forkSummary.canonical, 'main')
  assert.deepEqual(forkSummary.branches, [])
  assert.equal(forkSummary.localRevision, 1)
})

test('archive: validation errors, missing units and tampered in-memory bundles are refused', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await assert.rejects(readArchived(root, 'session-missing'), (error) => error.code === 'ARCHIVE_NOT_FOUND')
  assert.deepEqual(await listArchived(root), [])

  // Tampered in-memory bundle: events edited behind manifest hashes.
  const tampered = bundleB1()
  tampered.sessions[0].events[1].data.text = 'edited-after-export'
  await assert.rejects(importBundle(root, tampered), (error) => error.code === 'EVENTS_HASH_MISMATCH')
  assert.deepEqual(await listArchived(root), [])
  assert.equal(fs.existsSync(root), false)

  // Path traversal through rootSessionId is refused before any write.
  const evil = makeBundle([{ sessionId: 'session-root', events: [msg(0, 'x')] }])
  evil.manifest.rootSessionId = '../escape'
  await assert.rejects(importBundle(root, evil), (error) => error.code === 'INVALID_SESSION_ID')

  await importBundle(root, bundleB1(), { now: '2026-04-01T00:00:00.000Z' })
  await assert.rejects(readArchived(root, 'session-root', 'b-0000000000000000'), (error) => error.code === 'BRANCH_NOT_FOUND')
  await assert.rejects(readArchived(root, '../escape'), (error) => error.code === 'INVALID_SESSION_ID')
  await assert.rejects(resolveDivergence(root, 'session-root', { branchId: 'b-0000000000000000', action: 'keep-local' }), (error) => error.code === 'BRANCH_NOT_FOUND')
})

test('archive: concurrent imports of the same diverged bundle serialize and store exactly one branch', async (t) => {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await importBundle(root, bundleB1(), { now: '2026-02-01T00:00:00.000Z' })
  const results = await Promise.all([
    importBundle(root, bundleDivergent('root-CONCURRENT'), { now: '2026-02-04T00:00:00.000Z' }),
    importBundle(root, bundleDivergent('root-CONCURRENT'), { now: '2026-02-04T00:00:01.000Z' }),
  ])
  assert.ok(results.every((result) => result.result === 'diverged'))
  assert.equal(results[0].branchId, results[1].branchId)
  assert.equal(results.filter((result) => result.existing).length, 1)
  const state = JSON.parse(fs.readFileSync(path.join(root, 'session-root', 'state.json'), 'utf8'))
  assert.equal(state.branches.length, 1)
  assert.deepEqual(fs.readdirSync(path.join(root, 'session-root', 'branches')), [results[0].branchId])
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
})

async function forwardedArchive(t) {
  const base = tmpDir(t)
  const root = path.join(base, 'archive')
  await importBundle(root, bundleB1(), { now: '2026-02-01T00:00:00.000Z' })
  await importBundle(root, bundleB2(), { now: '2026-02-02T00:00:00.000Z' })
  return root
}

function writeJournal(root, journal) {
  fs.writeFileSync(path.join(root, 'journal.json'), JSON.stringify(journal))
}

test('recoverArchive: a prepared journal rolls back to the old canonical and removes the staging dir', async (t) => {
  const root = await forwardedArchive(t)
  const unit = path.join(root, 'session-root')
  fs.mkdirSync(path.join(root, 'tmp-crash1'), { recursive: true })
  fs.writeFileSync(path.join(root, 'tmp-crash1', 'staged.txt'), 'half-written new unit')
  writeJournal(root, {
    version: 1,
    txId: 'crash1',
    target: 'session-root',
    staging: 'tmp-crash1',
    backup: 'backup-session-root-crash1',
    hadTarget: true,
    phase: 'prepared',
    createdAt: '2026-02-03T00:00:00.000Z',
  })

  const result = await recoverArchive(root)
  assert.equal(result.recovered, true)
  assert.equal(result.action, 'rolled-back')
  assert.equal(result.rootSessionId, 'session-root')
  assert.deepEqual(texts(await readBundle(unit), 'session-root'), ['root-0', 'root-1', 'root-2'])
  assert.equal(fs.existsSync(path.join(root, 'tmp-crash1')), false)
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.equal(fs.existsSync(path.join(root, 'backup-session-root-crash1')), false)
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('tmp-')), [])
})

test('recoverArchive: crash between target->backup rename and journal update restores the backup', async (t) => {
  const root = await forwardedArchive(t)
  const unit = path.join(root, 'session-root')
  fs.renameSync(unit, path.join(root, 'backup-session-root-crash2'))
  fs.mkdirSync(path.join(root, 'tmp-crash2'), { recursive: true })
  fs.writeFileSync(path.join(root, 'tmp-crash2', 'staged.txt'), 'new unit staging')
  writeJournal(root, {
    version: 1,
    txId: 'crash2',
    target: 'session-root',
    staging: 'tmp-crash2',
    backup: 'backup-session-root-crash2',
    hadTarget: true,
    phase: 'prepared',
    createdAt: '2026-02-03T00:00:00.000Z',
  })
  assert.equal(fs.existsSync(unit), false)

  const result = await recoverArchive(root)
  assert.equal(result.action, 'rolled-back')
  assert.equal(result.restored, true)
  assert.equal(fs.existsSync(unit), true)
  assert.deepEqual(texts(await readBundle(unit), 'session-root'), ['root-0', 'root-1', 'root-2'])
  assert.equal(fs.existsSync(path.join(root, 'backup-session-root-crash2')), false)
  assert.equal(fs.existsSync(path.join(root, 'tmp-crash2')), false)
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
})

test('recoverArchive: crash after the staged dir replaced target (journal still backed-up) rolls back to the backup', async (t) => {
  const root = await forwardedArchive(t)
  const unit = path.join(root, 'session-root')
  fs.renameSync(unit, path.join(root, 'backup-session-root-crash3'))
  fs.mkdirSync(path.join(root, 'tmp-crash3'), { recursive: true })
  fs.writeFileSync(path.join(root, 'tmp-crash3', 'staged.txt'), 'uncommitted new unit')
  fs.renameSync(path.join(root, 'tmp-crash3'), unit)
  writeJournal(root, {
    version: 1,
    txId: 'crash3',
    target: 'session-root',
    staging: 'tmp-crash3',
    backup: 'backup-session-root-crash3',
    hadTarget: true,
    phase: 'backed-up',
    createdAt: '2026-02-03T00:00:00.000Z',
  })

  const result = await recoverArchive(root)
  assert.equal(result.action, 'rolled-back')
  assert.equal(result.restored, true)
  assert.equal(fs.existsSync(path.join(unit, 'staged.txt')), false)
  assert.deepEqual(texts(await readBundle(unit), 'session-root'), ['root-0', 'root-1', 'root-2'])
  assert.equal(fs.existsSync(path.join(root, 'backup-session-root-crash3')), false)
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('tmp-')), [])
})

test('recoverArchive: an installed journal is finalized (new target stays, backup retained, staging cleaned)', async (t) => {
  const root = await forwardedArchive(t)
  const unit = path.join(root, 'session-root')
  fs.renameSync(unit, path.join(root, 'backup-session-root-crash4'))
  fs.mkdirSync(path.join(root, 'tmp-crash4'), { recursive: true })
  fs.writeFileSync(path.join(root, 'tmp-crash4', 'committed.txt'), 'committed new unit')
  fs.renameSync(path.join(root, 'tmp-crash4'), unit)
  writeJournal(root, {
    version: 1,
    txId: 'crash4',
    target: 'session-root',
    staging: 'tmp-crash4',
    backup: 'backup-session-root-crash4',
    hadTarget: true,
    phase: 'installed',
    createdAt: '2026-02-03T00:00:00.000Z',
  })

  const result = await recoverArchive(root)
  assert.equal(result.recovered, true)
  assert.equal(result.action, 'finalized')
  assert.equal(fs.existsSync(path.join(unit, 'committed.txt')), true)
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.equal(fs.existsSync(path.join(root, 'tmp-crash4')), false)
  assert.equal(fs.existsSync(path.join(root, 'backup-session-root-crash4')), true)
  assert.ok(backupDirs(root).length <= 2)

  // A second recovery finds nothing to do.
  const clean = await recoverArchive(root)
  assert.deepEqual(clean, { recovered: false, action: null, rootSessionId: null })
})

test('recoverArchive: orphan temp dirs are cleaned, and the next import recovers automatically', async (t) => {
  const root = await forwardedArchive(t)
  fs.mkdirSync(path.join(root, 'tmp-orphan'), { recursive: true })
  fs.mkdirSync(path.join(root, '.tmp-bundle-orphan'), { recursive: true })
  const cleaned = await recoverArchive(root)
  assert.equal(cleaned.recovered, true)
  assert.equal(cleaned.action, 'cleaned-temp')
  assert.equal(fs.existsSync(path.join(root, 'tmp-orphan')), false)
  assert.equal(fs.existsSync(path.join(root, '.tmp-bundle-orphan')), false)

  // Simulate a crashed fast-forward, then import a new bundle: recovery runs first.
  const unit = path.join(root, 'session-root')
  fs.renameSync(unit, path.join(root, 'backup-session-root-crash5'))
  fs.mkdirSync(path.join(root, 'tmp-crash5'), { recursive: true })
  fs.writeFileSync(path.join(root, 'tmp-crash5', 'staged.txt'), 'stale')
  writeJournal(root, {
    version: 1,
    txId: 'crash5',
    target: 'session-root',
    staging: 'tmp-crash5',
    backup: 'backup-session-root-crash5',
    hadTarget: true,
    phase: 'prepared',
    createdAt: '2026-02-03T00:00:00.000Z',
  })
  const third = makeBundle(
    [
      { sessionId: 'session-root', events: [root0(), msg(1, 'root-1'), msg(2, 'root-2'), msg(3, 'root-3')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', origin: 'subagent', delegationDepth: 1, agentPreset: 'worker', events: [msg(0, 'child-0'), msg(1, 'child-1')] },
      { sessionId: 'session-grand', parentSessionId: 'session-child', origin: 'subagent', delegationDepth: 2, events: [msg(0, 'grand-0'), msg(1, 'grand-1')] },
    ],
    { bundleId: 'bundle-b3', revision: 3, attachmentsMeta: [meta1], attachmentsData: new Map([[id1, { buffer: att1 }]]) },
  )
  const result = await importBundle(root, third, { now: '2026-02-09T00:00:00.000Z' })
  assert.equal(result.result, 'fast-forward')
  assert.equal(result.localRevision, 3)
  assert.deepEqual(texts(await readArchived(root, 'session-root'), 'session-root'), ['root-0', 'root-1', 'root-2', 'root-3'])
  assert.equal(fs.existsSync(path.join(root, 'journal.json')), false)
  assert.equal(fs.existsSync(path.join(root, 'tmp-crash5')), false)
})
