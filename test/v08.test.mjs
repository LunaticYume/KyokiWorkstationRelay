import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildWorkspaceOffers, isSafeRelativeDir, normalizeMappingsDoc, setProfilePatch } from '../src/peer-mappings.js'
import { createSessionSync, normalizeRelativeDir, SYNC_PROTOCOL } from '../src/session-sync/background.js'

test('workspace offers publish relative directories and physical leaf names but no absolute paths or local ids', () => {
  const root = 'E:\\Work\\Shared'
  const workspaces = [
    { id: 'local-id-a', path: path.join(root, 'clients', 'acme'), title: 'Acme title' },
    { id: 'local-id-b', path: path.join(root, 'other', 'acme'), title: 'Other Acme' },
    { id: 'outside', path: 'E:\\Work\\Elsewhere', title: 'Outside' },
  ]
  const offers = buildWorkspaceOffers({
    shares: [{ shareId: 'share-1', rootPath: root }],
    workspaces, groupOf: () => 'g1',
  })
  assert.equal(offers.length, 2)
  assert.deepEqual(offers.map((entry) => entry.relativeDir), ['clients/acme', 'other/acme'])
  assert.deepEqual(offers.map((entry) => entry.leafName), ['acme', 'acme'], 'same basename is kept but not used as identity')
  assert.deepEqual(offers.map((entry) => entry.displayTitle), ['Acme title', 'Other Acme'])
  assert.equal(JSON.stringify(offers).includes('E:\\\\Work'), false)
  assert.equal(JSON.stringify(offers).includes('local-id-a'), false)
  assert.equal(isSafeRelativeDir('clients/acme'), true)
  assert.equal(isSafeRelativeDir('../escape'), false)
  assert.equal(isSafeRelativeDir('C:/absolute'), false)
  assert.equal(isSafeRelativeDir('/absolute'), false)
  assert.equal(isSafeRelativeDir('\\\\server\\share'), false)
  assert.equal(normalizeRelativeDir('clients\\acme/'), 'clients/acme')
  assert.equal(normalizeRelativeDir('clients/../acme'), null)
})

test('mapping profiles are local, peer-scoped and preserve ignored/linked decisions', () => {
  const base = normalizeMappingsDoc({ pending: [{ shareId: 's1', fromPeerId: 'p1' }] })
  let doc = setProfilePatch(base, 'p1', { remoteShareId: 's1', status: 'ignored' })
  doc = setProfilePatch(doc, 'p2', { remoteShareId: 's1', status: 'linked', localShareId: 'local-2' })
  assert.equal(doc.profiles.p1.shares.s1.status, 'ignored')
  assert.equal(doc.profiles.p2.shares.s1.status, 'linked')
  assert.equal(doc.profiles.p2.shares.s1.localShareId, 'local-2')
  doc = setProfilePatch(doc, 'p1', { remoteGroupId: 'gA', localGroupId: 'gB', aliasMode: 'remote', aliasLabel: '别名' })
  assert.deepEqual(doc.profiles.p1.groups.gA, { localGroupId: 'gB', aliasMode: 'remote', aliasLabel: '别名' })
  assert.equal(JSON.stringify(doc).includes('rootPath'), false)
})

test('session root selection honours all/selected, removes descendants and never re-exports relay-sync copies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwr-v08-'))
  try {
    const sync = createSessionSync({
      store: {}, root: dir, archiveRoot: path.join(dir, 'archive'), deviceId: 'dev',
      getPersistence: () => null, getAttachments: () => null, getWorkspaceIds: () => [], getLiveIds: () => [], getPeerToken: () => null,
    })
    const snapshots = [
      { header: { id: 'root', parentSession: null } },
      { header: { id: 'child', parentSession: 'root' } },
      { header: { id: 'other', parentSession: null } },
      { header: { id: 'copy', parentSession: null } },
    ]
    assert.deepEqual(sync.selectRoots({ allIds: ['root', 'child', 'other', 'copy'], mode: 'all', excluded: new Set(['copy']), snapshots }), ['other', 'root'])
    assert.deepEqual(sync.selectRoots({ allIds: ['root', 'child', 'other'], mode: 'selected', selectedIds: ['child'], snapshots }), ['child'], 'selecting only a child exports that session itself')
    assert.deepEqual(sync.selectRoots({ allIds: ['root', 'child'], mode: 'selected', selectedIds: ['root', 'child'], snapshots }), ['root'], 'selected ancestor already brings the child')
    assert.deepEqual(sync.selectRoots({ allIds: ['root'], mode: 'files', selectedIds: ['root'], snapshots }), [])
    assert.equal(SYNC_PROTOCOL, 'kyoki-session-sync/v1')
    assert.equal(sync.status().keys.length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
