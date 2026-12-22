import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeBundle } from '../src/session-sync/bundle.js'
import {
  bundleContentDigest,
  compareEvents,
  eventHashList,
  planBundleSync,
} from '../src/session-sync/compare.js'

function msg(seq, text) {
  return { type: 'message', seq, time: 1700000000000 + seq * 1000, data: { text } }
}

/** Build a decoded in-memory bundle from compact session specs. */
function bundle(spec, { bundleId = 'bundle-1', rootId = 'session-root', revision = 1, createdAt = '2026-01-01T00:00:00.000Z', normalize = true } = {}) {
  const manifest = {
    schema: 'kyoki.session-bundle/v1',
    bundleId,
    sourceDeviceId: 'device-a',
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
      attachments: [],
    })),
    attachments: [],
    createdAt,
    baseRevision: 0,
  }
  const rawSessions = spec.map((session) => ({ sessionId: session.sessionId, events: session.events }))
  if (!normalize) return { manifest, sessions: rawSessions, attachmentsData: new Map() }
  const normalized = normalizeBundle({ manifest, sessions: rawSessions })
  return { manifest: normalized.manifest, sessions: normalized.sessions, attachmentsData: new Map() }
}

test('compareEvents covers identical / remoteAhead / localAhead / diverged / empty cases', () => {
  const e0 = msg(0, 'zero')
  const e1 = msg(1, 'one')
  const e2 = msg(2, 'two')

  assert.deepEqual(compareEvents([e0, e1], [e0, e1]), { kind: 'identical' })
  assert.deepEqual(compareEvents([], []), { kind: 'identical' })

  const ahead = compareEvents([e0], [e0, e1, e2])
  assert.equal(ahead.kind, 'remoteAhead')
  assert.equal(ahead.commonLength, 1)
  assert.deepEqual(ahead.appendEvents, [e1, e2])

  const emptyLocal = compareEvents([], [e0, e1])
  assert.equal(emptyLocal.kind, 'remoteAhead')
  assert.equal(emptyLocal.commonLength, 0)
  assert.deepEqual(emptyLocal.appendEvents, [e0, e1])

  assert.deepEqual(compareEvents([e0, e1, e2], [e0]), { kind: 'localAhead', aheadLength: 2 })
  assert.deepEqual(compareEvents([e0], []), { kind: 'localAhead', aheadLength: 1 })

  // Same length, different content.
  assert.deepEqual(compareEvents([e0, e1], [e0, msg(1, 'changed')]), { kind: 'diverged', atSeq: 1 })
  // Both sides ahead of the common prefix.
  assert.deepEqual(compareEvents([e0, e1, msg(2, 'local')], [e0, e1, msg(2, 'remote')]), { kind: 'diverged', atSeq: 2 })
  assert.deepEqual(compareEvents([msg(0, 'x')], [msg(0, 'y')]), { kind: 'diverged', atSeq: 0 })

  assert.equal(eventHashList([e0, e1]).length, 2)
  assert.equal(eventHashList([e0, e1])[0], eventHashList([e0])[0])
  assert.throws(() => eventHashList('nope'), (error) => error.code === 'INVALID_EVENTS')
})

test('planBundleSync: null local imports, identical content is noop regardless of order', () => {
  const root = [msg(0, 'hello')]
  const remote = bundle([{ sessionId: 'session-root', events: root }])
  assert.deepEqual(planBundleSync(null, remote), { action: 'import' })

  const local = bundle([
    { sessionId: 'session-root', events: root },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ])
  const remoteReordered = bundle([
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
    { sessionId: 'session-root', events: root },
  ])
  assert.deepEqual(planBundleSync(local, remoteReordered), { action: 'noop' })
  assert.deepEqual(planBundleSync(local, local), { action: 'noop' })
})

test('planBundleSync: fast-forward appends events and accepts new child sessions', () => {
  const local = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', delegationDepth: 1, events: [msg(0, 'kid')] },
  ])
  const remote = bundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b'), msg(2, 'c')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', delegationDepth: 1, events: [msg(0, 'kid'), msg(1, 'kid2')] },
      { sessionId: 'session-grandchild', parentSessionId: 'session-child', delegationDepth: 2, events: [msg(0, 'grand'), msg(1, 'grand2')] },
    ],
    { bundleId: 'bundle-2', revision: 2 },
  )
  const plan = planBundleSync(local, remote)
  assert.equal(plan.action, 'fast-forward')
  const byId = new Map(plan.sessions.map((entry) => [entry.sessionId, entry]))
  assert.equal(byId.get('session-root').action, 'append')
  assert.equal(byId.get('session-root').commonLength, 2)
  assert.deepEqual(byId.get('session-root').appendEvents, [msg(2, 'c')])
  assert.equal(byId.get('session-child').action, 'append')
  assert.equal(byId.get('session-child').commonLength, 1)
  assert.deepEqual(byId.get('session-child').appendEvents, [msg(1, 'kid2')])
  assert.equal(byId.get('session-grandchild').action, 'add')
  assert.equal(byId.get('session-grandchild').commonLength, 0)
  assert.deepEqual(byId.get('session-grandchild').appendEvents, [msg(0, 'grand'), msg(1, 'grand2')])
  assert.equal(plan.sessions.length, 3)
})

test('planBundleSync: local ahead on one session does not block fast-forward on another', () => {
  const local = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b'), msg(2, 'local-only')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ])
  const remote = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid'), msg(1, 'kid2')] },
  ])
  const plan = planBundleSync(local, remote)
  assert.equal(plan.action, 'fast-forward')
  assert.deepEqual(plan.sessions.map((entry) => entry.sessionId), ['session-child'])
  assert.equal(plan.sessions[0].commonLength, 1)

  // Remote strictly behind on every session: stale, nothing to do.
  const stale = planBundleSync(local, bundle([
    { sessionId: 'session-root', events: [msg(0, 'a')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ]))
  assert.deepEqual(stale, { action: 'noop', stale: true })
})

test('planBundleSync: diverged events, missing sessions, parent/metadata changes isolate the unit', () => {
  const baseSpec = [
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ]
  const local = bundle(baseSpec)

  const sameLengthDiverged = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'DIFFERENT')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ])
  const bothAhead = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b'), msg(2, 'remote')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid'), msg(1, 'kid-remote')] },
  ])
  const localAhead = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b'), msg(2, 'local')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid'), msg(1, 'kid-local')] },
  ])
  let plan = planBundleSync(local, sameLengthDiverged)
  assert.equal(plan.action, 'diverged')
  assert.deepEqual(plan.branches, [{ sessionId: 'session-root', atSeq: 1, reason: 'events-diverged' }])

  plan = planBundleSync(local, bothAhead)
  assert.equal(plan.action, 'fast-forward')
  plan = planBundleSync(localAhead, bothAhead)
  assert.equal(plan.action, 'diverged')
  assert.deepEqual(plan.branches, [
    { sessionId: 'session-root', atSeq: 2, reason: 'events-diverged' },
    { sessionId: 'session-child', atSeq: 1, reason: 'events-diverged' },
  ])

  // Remote dropped a session the archive knows.
  const missing = bundle([{ sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] }])
  plan = planBundleSync(local, missing)
  assert.equal(plan.action, 'diverged')
  assert.deepEqual(plan.branches, [{ sessionId: 'session-child', atSeq: 0, reason: 'missing-in-remote' }])

  // Parent relationship changed in remote.
  const reparented = bundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
      { sessionId: 'session-child', parentSessionId: null, origin: 'subagent', events: [msg(0, 'kid')] },
    ],
    { normalize: false },
  )
  plan = planBundleSync(local, reparented)
  assert.equal(plan.action, 'diverged')
  assert.ok(plan.branches.some((branch) => branch.sessionId === 'session-child' && branch.reason === 'parent-changed'))

  // Other header metadata changed (cwd).
  const moved = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')], cwd: '/somewhere/else' },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ])
  plan = planBundleSync(local, moved)
  assert.equal(plan.action, 'diverged')
  assert.deepEqual(plan.branches, [{ sessionId: 'session-root', atSeq: 0, reason: 'metadata-changed' }])

  // Remote declares a different root.
  const rerooted = bundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
      { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
    ],
    { rootId: 'session-child', normalize: false },
  )
  plan = planBundleSync(local, rerooted)
  assert.equal(plan.action, 'diverged')
  assert.ok(plan.branches.some((branch) => branch.reason === 'root-changed'))
})

test('planBundleSync: a new remote session whose ancestor chain is not locally known is diverged', () => {
  const local = bundle([{ sessionId: 'session-root', events: [msg(0, 'a')] }])
  // A new session under an unknown parent that only exists in the remote bundle.
  const remoteUnknown = bundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
      { sessionId: 'session-unknown-parent', parentSessionId: 'ghost-parent', events: [msg(0, 'u')] },
      { sessionId: 'session-unknown-child', parentSessionId: 'session-unknown-parent', events: [msg(0, 'u2')] },
    ],
    { normalize: false },
  )
  const plan = planBundleSync(local, remoteUnknown)
  assert.equal(plan.action, 'diverged')
  const ids = plan.branches.map((branch) => branch.sessionId).sort()
  assert.deepEqual(ids, ['session-unknown-child', 'session-unknown-parent'])
  assert.ok(plan.branches.every((branch) => branch.reason === 'unknown-ancestor'))

  // A remote-only root (parentSessionId null) cannot join the unit.
  const remoteNewRoot = bundle(
    [
      { sessionId: 'session-root', events: [msg(0, 'a')] },
      { sessionId: 'session-second-root', parentSessionId: null, events: [msg(0, 's')] },
    ],
    { normalize: false },
  )
  const secondPlan = planBundleSync(local, remoteNewRoot)
  assert.equal(secondPlan.action, 'diverged')
  assert.deepEqual(secondPlan.branches, [{ sessionId: 'session-second-root', atSeq: 0, reason: 'new-root' }])
})

test('bundleContentDigest ignores bundleId/timestamps but reflects content and header metadata', () => {
  const spec = [
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'b')] },
    { sessionId: 'session-child', parentSessionId: 'session-root', events: [msg(0, 'kid')] },
  ]
  const a = bundle(spec, { bundleId: 'one', createdAt: '2026-01-01T00:00:00.000Z', revision: 1 })
  const b = bundle([spec[1], spec[0]], { bundleId: 'two', createdAt: '2026-06-06T00:00:00.000Z', revision: 9 })
  assert.equal(bundleContentDigest(a), bundleContentDigest(b))

  const changedEvent = bundle([
    { sessionId: 'session-root', events: [msg(0, 'a'), msg(1, 'CHANGED')] },
    spec[1],
  ])
  assert.notEqual(bundleContentDigest(a), bundleContentDigest(changedEvent))

  const changedHeader = bundle(spec.map((session) => ({ ...session, cwd: '/other' })))
  assert.notEqual(bundleContentDigest(a), bundleContentDigest(changedHeader))
})
