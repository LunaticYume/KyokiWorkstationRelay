import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Workspace partition model, version 2.
 *
 * The plugin's own partitions document is the single durable truth for
 * grouping. dsh-homepage is only an import source: a complete grouped snapshot
 * is copied (and persisted) once, and the copy survives homepage being closed,
 * disabled or broken. Local edits turn a mirrored group into a Relay-owned one
 * that homepage can no longer overwrite.
 *
 * Cross-device sync uses share ids, never workspace ids, because workspace
 * ids are per-device. Local-only memberships (for workspaces that were never
 * registered as shares) live in `workspaceMembers` and are never published.
 *
 * Every record carries a Lamport revision `{ c, d }`; merges pick the greater
 * `(c, d)` deterministically, so any order or replay of the same remote
 * documents converges to the same result. Deletions are tombstones, never
 * absences.
 */

function iso(now) {
  return new Date(now ?? Date.now()).toISOString()
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function randomId() {
  return crypto.randomUUID()
}

function revNewer(a, b) {
  const ac = Number(a?.c ?? 0)
  const bc = Number(b?.c ?? 0)
  if (ac !== bc) return ac > bc
  return String(a?.d ?? '') > String(b?.d ?? '')
}

function bump(doc, deviceId, now) {
  const lamport = Number(doc.lamport ?? 0) + 1
  return { lamport, rev: { c: lamport, d: deviceId }, updatedAt: iso(now) }
}

export function emptyDoc(deviceId) {
  return {
    version: 2,
    deviceId,
    lamport: 0,
    groups: {},
    members: {},
    workspaceMembers: {},
    view: {},
    updatedAt: iso(0),
  }
}

export function isV2(doc) {
  return Boolean(doc) && doc.version === 2 && doc.groups !== null && typeof doc.groups === 'object' && !Array.isArray(doc.groups)
}

function normalizeV2(doc, deviceId) {
  const base = emptyDoc(deviceId)
  return {
    ...base,
    ...clone(doc),
    deviceId: doc?.deviceId || deviceId,
    groups: isV2(doc) ? clone(doc.groups) : {},
    members: doc?.members && typeof doc.members === 'object' && !Array.isArray(doc.members) ? clone(doc.members) : {},
    workspaceMembers: doc?.workspaceMembers && typeof doc.workspaceMembers === 'object' ? clone(doc.workspaceMembers) : {},
    view: doc?.view && typeof doc.view === 'object' ? clone(doc.view) : {},
    lamport: Number(doc?.lamport ?? 0),
  }
}

/**
 * Convert a version-1 document (or return an already-version-2 one).
 * v1 `members` were keyed by workspace id; a key that names a share, or a
 * workspace bound to a share, becomes a synced `members[shareId]` entry.
 * Anything unrecognised is kept, locally, in `workspaceMembers` — never dropped.
 */
export function migrateDoc(doc, { deviceId, shares = [], now } = {}) {
  if (isV2(doc)) return normalizeV2(doc, deviceId)
  const next = emptyDoc(deviceId)
  next.updatedAt = iso(now)
  const groups = Array.isArray(doc?.groups) ? doc.groups : []
  for (const group of groups) {
    if (!group || typeof group.id !== 'string' || group.id === '') continue
    next.groups[group.id] = {
      id: group.id,
      title: String(group.title ?? ''),
      color: typeof group.color === 'string' ? group.color : null,
      icon: typeof group.icon === 'string' ? group.icon : null,
      parentId: null,
      order: Number.isFinite(group.order) ? group.order : 0,
      collapsed: Boolean(group.collapsed),
      origin: { kind: 'local', key: null },
      rev: { c: 1, d: deviceId },
      deleted: false,
      updatedAt: iso(now),
    }
  }
  const shareIdSet = new Set(shares.map((share) => share.shareId))
  const shareByWorkspace = new Map(shares.filter((share) => share.workspaceId).map((share) => [share.workspaceId, share.shareId]))
  for (const [key, member] of Object.entries(doc?.members ?? {})) {
    if (!member || typeof member !== 'object') continue
    const groupId = member.group ?? member.groupId ?? null
    const record = { groupId: groupId === undefined ? null : groupId, rev: { c: 1, d: deviceId }, deleted: false, updatedAt: iso(now), source: 'local' }
    if (shareIdSet.has(key)) next.members[key] = record
    else if (shareByWorkspace.has(key)) next.members[shareByWorkspace.get(key)] = record
    else next.workspaceMembers[key] = record
  }
  next.view = doc?.view && typeof doc.view === 'object' ? clone(doc.view) : {}
  next.lamport = 1
  return next
}

/** Tree projection: only surviving groups, sorted, plus orphans whose parent is gone. */
function groupOrder(a, b) {
  return (a.order ?? 0) - (b.order ?? 0) || String(a.title ?? '').localeCompare(String(b.title ?? '')) || String(a.id).localeCompare(String(b.id))
}

/**
 * Make the parent graph safe to render: missing/tombstoned parents become
 * roots, and each cycle loses the lexicographically smallest id's parent edge.
 * The result depends only on the final records, never on merge order.
 */
export function normalizeHierarchy(groupsObject) {
  const groups = clone(groupsObject ?? {})
  const alive = new Set(Object.values(groups).filter((group) => group && !group.deleted).map((group) => group.id))
  let changed = false
  for (const id of alive) {
    const group = groups[id]
    if (group.parentId === id || (group.parentId && !alive.has(group.parentId))) {
      group.parentId = null
      changed = true
    }
  }
  for (;;) {
    let cycle = null
    for (const start of [...alive].sort()) {
      const path = []
      const at = new Map()
      let cursor = start
      while (cursor && alive.has(cursor) && groups[cursor]) {
        if (at.has(cursor)) {
          cycle = path.slice(at.get(cursor))
          break
        }
        at.set(cursor, path.length)
        path.push(cursor)
        cursor = groups[cursor].parentId ?? null
      }
      if (cycle) break
    }
    if (!cycle) break
    const cut = [...cycle].sort()[0]
    groups[cut].parentId = null
    changed = true
  }
  return { groups, changed }
}

export function organize(doc) {
  const raw = Object.values(doc?.groups ?? {}).filter((group) => group && !group.deleted)
  const ids = new Set(raw.map((group) => group.id))
  const orphans = []
  for (const group of raw) {
    if (group.parentId && !ids.has(group.parentId)) orphans.push(group.id)
  }
  const normalized = normalizeHierarchy(doc?.groups ?? {}).groups
  const groups = Object.values(normalized).filter((group) => group && !group.deleted)
  const sorted = [...groups].sort(groupOrder)
  const aliveMembers = Object.fromEntries(Object.entries(doc?.members ?? {}).filter(([, member]) => member && !member.deleted))
  const aliveWorkspaceMembers = Object.fromEntries(Object.entries(doc?.workspaceMembers ?? {}).filter(([, member]) => member && !member.deleted))
  return { groups: sorted, members: aliveMembers, workspaceMembers: aliveWorkspaceMembers, orphans }
}

function resolveGroup(doc, groupId) {
  if (!groupId) return null
  const group = doc?.groups?.[groupId]
  if (!group || group.deleted) return null
  return group
}

export function groupForShare(doc, shareId) {
  const member = doc?.members?.[shareId]
  if (!member || member.deleted) return null
  return resolveGroup(doc, member.groupId)
}

export function groupForWorkspace(doc, workspaceId, shares = []) {
  const share = shares.find((entry) => entry.workspaceId === workspaceId)
  if (share) {
    const member = doc?.members?.[share.shareId]
    if (member) return member.deleted ? null : resolveGroup(doc, member.groupId)
  }
  const local = doc?.workspaceMembers?.[workspaceId]
  if (!local || local.deleted) return null
  return resolveGroup(doc, local.groupId)
}

export function addGroup(doc, { title, parentId = null, color = null, icon = null, order = undefined } = {}, { deviceId, now } = {}) {
  const name = typeof title === 'string' ? title.trim() : ''
  if (name === '') return { ok: false, error: 'group title is required' }
  if (parentId !== null && parentId !== undefined) {
    if (!resolveGroup(doc, parentId)) return { ok: false, error: `parent group '${parentId}' does not exist` }
  }
  const next = normalizeV2(doc, deviceId)
  const parentKey = parentId ?? null
  const siblings = Object.values(next.groups).filter((entry) => entry && !entry.deleted && (entry.parentId ?? null) === parentKey)
  const nextOrder = Number.isFinite(order)
    ? order
    : (siblings.length === 0 ? 0 : siblings.reduce((max, entry) => Math.max(max, Number(entry.order ?? 0)), -1) + 1)
  const groupId = randomId()
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.groups[groupId] = {
    id: groupId,
    title: name,
    color: typeof color === 'string' ? color : null,
    icon: typeof icon === 'string' ? icon : null,
    parentId: parentId ?? null,
    order: nextOrder,
    collapsed: false,
    origin: { kind: 'local', key: null },
    rev,
    deleted: false,
    updatedAt,
  }
  return { ok: true, doc: next, groupId }
}

function wouldCycle(doc, groupId, parentId) {
  let cursor = parentId
  const seen = new Set()
  while (cursor) {
    if (cursor === groupId) return true
    if (seen.has(cursor)) return true
    seen.add(cursor)
    cursor = doc?.groups?.[cursor]?.parentId ?? null
  }
  return false
}

export function updateGroup(doc, groupId, patch = {}, { deviceId, now } = {}) {
  if (!resolveGroup(doc, groupId)) return { ok: false, error: `group '${groupId}' does not exist` }
  const next = normalizeV2(doc, deviceId)
  const group = next.groups[groupId]
  const parentChanging = patch.parentId !== undefined && (patch.parentId ?? null) !== (group.parentId ?? null)
  if (patch.parentId !== undefined && patch.parentId !== null) {
    if (!resolveGroup(next, patch.parentId)) return { ok: false, error: `parent group '${patch.parentId}' does not exist` }
    if (wouldCycle(next, groupId, patch.parentId)) return { ok: false, error: 'that parent would create a cycle' }
  }
  const title = patch.title !== undefined ? String(patch.title).trim() : group.title
  if (title === '') return { ok: false, error: 'group title is required' }
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.groups[groupId] = {
    ...group,
    title,
    color: patch.color !== undefined ? (typeof patch.color === 'string' ? patch.color : null) : group.color,
    icon: patch.icon !== undefined ? (typeof patch.icon === 'string' ? patch.icon : null) : group.icon,
    parentId: parentChanging ? group.parentId : (patch.parentId !== undefined ? patch.parentId : group.parentId),
    order: patch.order !== undefined && Number.isFinite(patch.order) ? patch.order : group.order,
    collapsed: typeof patch.collapsed === 'boolean' ? patch.collapsed : group.collapsed,
    // Local edit makes the group Relay-owned: homepage refreshes stop touching it.
    origin: { kind: 'local', key: group.origin?.key ?? null },
    rev,
    updatedAt,
  }
  if (!parentChanging) return { ok: true, doc: next }
  const moved = moveGroup(next, groupId, { parentId: patch.parentId ?? null, beforeId: null }, { deviceId, now })
  return moved.ok ? { ok: true, doc: moved.doc } : moved
}

function reparentChildren(doc, parentId, excludeId = null) {
  return Object.values(doc.groups ?? {})
    .filter((group) => group && !group.deleted && group.id !== excludeId && (group.parentId ?? null) === (parentId ?? null))
    .sort(groupOrder)
}

function isDescendantOf(doc, candidateId, ancestorId) {
  const seen = new Set()
  let cursor = candidateId
  while (cursor && !seen.has(cursor)) {
    if (cursor === ancestorId) return true
    seen.add(cursor)
    cursor = resolveGroup(doc, cursor)?.parentId ?? null
  }
  return false
}

function touchGroup(doc, id, updates, { deviceId, now }) {
  const group = doc.groups[id]
  const next = { ...group, ...updates }
  if ((next.parentId ?? null) === (group.parentId ?? null) && (next.order ?? 0) === (group.order ?? 0)) return false
  const { lamport, rev, updatedAt } = bump(doc, deviceId, now)
  doc.lamport = lamport
  doc.updatedAt = updatedAt
  doc.groups[id] = { ...next, rev, updatedAt }
  return true
}

/**
 * Atomically move a group under another parent (or the root) and renumber the
 * old and new sibling lists. Descendants keep their parent pointers.
 */
export function moveGroup(doc, groupId, { parentId = null, beforeId = null } = {}, { deviceId, now } = {}) {
  const id = typeof groupId === 'string' ? groupId.trim() : ''
  const group = resolveGroup(doc, id)
  if (!group) return { ok: false, error: `group '${id}' does not exist` }
  const targetParent = parentId === undefined ? (group.parentId ?? null) : (parentId ?? null)
  if (targetParent === id) return { ok: false, error: 'a group cannot be its own parent' }
  if (targetParent !== null) {
    if (!resolveGroup(doc, targetParent)) return { ok: false, error: `parent group '${targetParent}' does not exist` }
    if (isDescendantOf(doc, targetParent, id)) return { ok: false, error: 'that parent would create a cycle' }
  }
  if (beforeId !== null && beforeId !== undefined) {
    if (beforeId === id) return { ok: false, error: 'beforeId must name another group' }
    const anchor = resolveGroup(doc, beforeId)
    if (!anchor) return { ok: false, error: `anchor group '${beforeId}' does not exist` }
    if ((anchor.parentId ?? null) !== targetParent) return { ok: false, error: 'beforeId must be a sibling under the target parent' }
  }
  const next = normalizeV2(doc, deviceId)
  const oldParent = group.parentId ?? null
  const oldSiblings = reparentChildren(next, oldParent, id)
  const targetSiblings = reparentChildren(next, targetParent, id)
  let index = targetSiblings.length
  if (beforeId !== null && beforeId !== undefined) {
    const found = targetSiblings.findIndex((entry) => entry.id === beforeId)
    if (found === -1) return { ok: false, error: 'beforeId must be a sibling under the target parent' }
    index = found
  }
  const finalSiblings = [...targetSiblings.slice(0, index), { ...group, parentId: targetParent, order: index }, ...targetSiblings.slice(index)]
  let changed = false
  for (let order = 0; order < finalSiblings.length; order += 1) {
    const entry = finalSiblings[order]
    if (touchGroup(next, entry.id, { parentId: targetParent, order }, { deviceId, now })) changed = true
  }
  if (oldParent !== targetParent) {
    for (let order = 0; order < oldSiblings.length; order += 1) {
      if (touchGroup(next, oldSiblings[order].id, { order }, { deviceId, now })) changed = true
    }
  }
  return { ok: true, doc: next, changed, groupId: id, parentId: targetParent, order: index }
}

/**
 * Insert a new parent above one existing group. The new parent takes the old
 * group's place among its siblings and the old group becomes its first child.
 */
export function addParentGroup(doc, groupId, { title, color = null, icon = null } = {}, { deviceId, now } = {}) {
  const name = typeof title === 'string' ? title.trim() : ''
  if (name === '') return { ok: false, error: 'group title is required' }
  const id = typeof groupId === 'string' ? groupId.trim() : ''
  const group = resolveGroup(doc, id)
  if (!group) return { ok: false, error: `group '${id}' does not exist` }
  const next = normalizeV2(doc, deviceId)
  const oldParent = group.parentId ?? null
  const siblings = reparentChildren(next, oldParent)
  const index = siblings.findIndex((entry) => entry.id === id)
  if (index < 0) return { ok: false, error: `group '${id}' does not exist` }
  const newParentId = randomId()
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.groups[newParentId] = {
    id: newParentId,
    title: name,
    color: typeof color === 'string' && color !== '' ? color : null,
    icon: typeof icon === 'string' && icon !== '' ? icon : null,
    parentId: oldParent,
    order: index,
    collapsed: false,
    origin: { kind: 'local', key: null },
    rev,
    deleted: false,
    updatedAt,
  }
  touchGroup(next, id, { parentId: newParentId, order: 0 }, { deviceId, now })
  const remaining = siblings.filter((entry) => entry.id !== id)
  const ordered = [...remaining.slice(0, index), { id: newParentId }, ...remaining.slice(index)]
  for (let order = 0; order < ordered.length; order += 1) {
    if (ordered[order].id !== newParentId) touchGroup(next, ordered[order].id, { order }, { deviceId, now })
  }
  return { ok: true, doc: next, newParentId, groupId: id, parentId: oldParent, order: index }
}

export function deleteGroup(doc, groupId, { deviceId, now } = {}) {
  if (!resolveGroup(doc, groupId)) return { ok: false, error: `group '${groupId}' does not exist` }
  const next = normalizeV2(doc, deviceId)
  const group = next.groups[groupId]
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.groups[groupId] = { ...group, deleted: true, rev, updatedAt }
  return { ok: true, doc: next }
}

export function assignShare(doc, shareId, groupId, { deviceId, now, source = 'local' } = {}) {
  const id = typeof shareId === 'string' ? shareId.trim() : ''
  if (id === '') return { ok: false, error: 'shareId is required' }
  if (groupId !== null && !resolveGroup(doc, groupId)) return { ok: false, error: `group '${groupId}' does not exist` }
  const next = normalizeV2(doc, deviceId)
  const current = next.members[id]
  if (current && !current.deleted && (current.groupId ?? null) === (groupId ?? null) && (current.source ?? 'local') === source) {
    return { ok: true, doc: next, changed: false }
  }
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.members[id] = { groupId: groupId ?? null, rev, deleted: false, updatedAt, source }
  return { ok: true, doc: next, changed: true }
}

export function assignWorkspace(doc, workspaceId, groupId, { deviceId, now, source = 'local' } = {}) {
  const id = typeof workspaceId === 'string' ? workspaceId.trim() : ''
  if (id === '') return { ok: false, error: 'workspaceId is required' }
  if (groupId !== null && !resolveGroup(doc, groupId)) return { ok: false, error: `group '${groupId}' does not exist` }
  const next = normalizeV2(doc, deviceId)
  const current = next.workspaceMembers[id]
  if (current && !current.deleted && (current.groupId ?? null) === (groupId ?? null) && (current.source ?? 'local') === source) {
    return { ok: true, doc: next, changed: false }
  }
  const { lamport, rev, updatedAt } = bump(next, deviceId, now)
  next.lamport = lamport
  next.updatedAt = updatedAt
  next.workspaceMembers[id] = { groupId: groupId ?? null, rev, deleted: false, updatedAt, source }
  return { ok: true, doc: next, changed: true }
}

/**
 * One-time migration of the grouping that dsh-homepage had stored in its own
 * settings file (`<DSH_HOME>/storages/dsh-homepage/sidebar-layout.json`).
 *
 * This is a pure data import: no homepage service, code or runtime dependency
 * is involved, and after this call the plugin never reads that file again. The
 * legacy `mode` is deliberately ignored — groups and members present in the
 * file are imported even when homepage currently shows its native sidebar.
 */
export function importLegacyHomepageLayout(doc, layout, { deviceId, shares = [], now } = {}) {
  const base = normalizeV2(doc, deviceId)
  const empty = { imported: false, changed: false, doc: base, groupMap: {}, groupCount: 0, memberCount: 0 }
  const groups = Array.isArray(layout?.groups)
    ? layout.groups.filter((group) => group && typeof group.id === 'string' && group.id !== '')
    : []
  if (groups.length === 0) return empty
  // One-time only: never overwrite or merge into a document that already has groups.
  if (Object.keys(base.groups).length > 0) return empty

  let next = base
  let changed = false
  const groupMap = {}
  for (const legacy of groups) {
    let groupId = legacy.id
    if (next.groups[groupId]) groupId = randomId()
    const { lamport, rev, updatedAt } = bump(next, deviceId, now)
    next.lamport = lamport
    next.updatedAt = updatedAt
    next.groups[groupId] = {
      id: groupId,
      title: String(legacy.title ?? legacy.id),
      color: typeof legacy.color === 'string' ? legacy.color : null,
      icon: typeof legacy.icon === 'string' ? legacy.icon : null,
      parentId: null,
      order: Number.isFinite(legacy.order) ? legacy.order : 0,
      collapsed: Boolean(legacy.collapsed),
      origin: { kind: 'local', key: null },
      rev,
      deleted: false,
      updatedAt,
    }
    groupMap[legacy.id] = groupId
    changed = true
  }

  const shareByWorkspace = new Map(shares.filter((share) => share.workspaceId).map((share) => [share.workspaceId, share.shareId]))
  let memberCount = 0
  for (const [workspaceId, member] of Object.entries(layout?.members ?? {})) {
    const target = member && typeof member === 'object' ? groupMap[member.group] : null
    if (!target) continue
    memberCount += 1
    const local = assignWorkspace(next, workspaceId, target, { deviceId, now })
    if (local.ok) {
      next = local.doc
      if (local.changed) changed = true
    }
    const shareId = shareByWorkspace.get(workspaceId)
    if (shareId) {
      const shared = assignShare(next, shareId, target, { deviceId, now })
      if (shared.ok) {
        next = shared.doc
        if (shared.changed) changed = true
      }
    }
  }
  return { imported: true, changed, doc: next, groupMap, groupCount: groups.length, memberCount }
}

/**
 * When a workspace that already had a local grouping is registered as a share,
 * carry that grouping over to the synced `members[shareId]` entry.
 */
export function ensureWorkspaceGroupingOnShare(doc, share, { deviceId, now } = {}) {
  const next = normalizeV2(doc, deviceId)
  if (!share || typeof share.shareId !== 'string' || typeof share.workspaceId !== 'string') return { doc: next, changed: false }
  const existing = next.members[share.shareId]
  if (existing && !existing.deleted && existing.groupId) return { doc: next, changed: false }
  const local = next.workspaceMembers[share.workspaceId]
  if (!local || local.deleted || !local.groupId) return { doc: next, changed: false }
  if (!resolveGroup(next, local.groupId)) return { doc: next, changed: false }
  const assigned = assignShare(next, share.shareId, local.groupId, { deviceId, now })
  return assigned.ok ? { doc: assigned.doc, changed: assigned.changed } : { doc: next, changed: false }
}

/**
 * What one device may disclose to a peer that is scoped to `allowedShareIds`:
 * members for those shares, the groups they reference with their ancestors,
 * and tombstone ids (titles cleared) so deletions can propagate. Groups the
 * peer has no business seeing never appear.
 */
export function publishDoc(doc, allowedShareIds = []) {
  const allowed = new Set(allowedShareIds)
  const sourceGroups = normalizeHierarchy(doc?.groups ?? {}).groups
  const groups = {}
  const members = {}
  const keep = new Set()
  for (const [shareId, member] of Object.entries(doc?.members ?? {})) {
    if (!allowed.has(shareId) || !member) continue
    members[shareId] = clone(member)
    let cursor = member.groupId
    while (cursor && sourceGroups?.[cursor] && !sourceGroups[cursor].deleted && !keep.has(cursor)) {
      keep.add(cursor)
      cursor = sourceGroups[cursor].parentId
    }
  }
  for (const id of keep) groups[id] = clone(sourceGroups[id])
  for (const [id, group] of Object.entries(doc?.groups ?? {})) {
    if (!group?.deleted) continue
    // Tombstones propagate deletion without leaking any title.
    groups[id] = { ...clone(group), title: '', color: null, icon: null }
  }
  return {
    version: 2,
    deviceId: doc?.deviceId ?? null,
    lamport: Number(doc?.lamport ?? 0),
    groups,
    members,
  }
}

/** Deterministic, order-independent merge of a peer's v2 fragment into ours. */
export function mergeDoc(local, remote, { deviceId } = {}) {
  const next = normalizeV2(local, deviceId)
  if (!remote || typeof remote !== 'object' || remote.version !== 2) return { doc: next, changed: false }
  let changed = false
  // A tombstone never carries display fields; normalising here makes the
  // merged document independent of which side's tombstone won.
  const tombstone = (record) => {
    if (!record.deleted) return record
    if (record.title === '' && record.color === null && record.icon === null) return record
    return { ...record, title: '', color: null, icon: null }
  }
  for (const [id, incoming] of Object.entries(remote.groups ?? {})) {
    if (!incoming || typeof incoming !== 'object') continue
    const current = next.groups[id]
    // A tombstone is terminal: a clock-skewed or concurrent live record never
    // revives a deleted group. Between two tombstones the newer revision wins.
    const winner = !current
      ? incoming
      : (current.deleted || incoming.deleted
        ? ((incoming.deleted && !current.deleted) || (incoming.deleted === current.deleted && revNewer(incoming.rev, current.rev)) ? incoming : current)
        : (revNewer(incoming.rev, current.rev) ? incoming : current))
    const normalized = tombstone(winner)
    if (!current || JSON.stringify(current) !== JSON.stringify(normalized)) {
      next.groups[id] = clone(normalized)
      changed = true
    }
  }
  for (const [shareId, incoming] of Object.entries(remote.members ?? {})) {
    if (!incoming || typeof incoming !== 'object') continue
    const current = next.members[shareId]
    if (!current || revNewer(incoming.rev, current.rev)) {
      if (JSON.stringify(current) !== JSON.stringify(incoming)) {
        next.members[shareId] = clone(incoming)
        changed = true
      }
    }
  }
  const lamport = Math.max(Number(next.lamport ?? 0), Number(remote.lamport ?? 0))
  if (next.lamport !== lamport) {
    next.lamport = lamport
    changed = true
  }
  const normalized = normalizeHierarchy(next.groups)
  if (normalized.changed) {
    next.groups = normalized.groups
    changed = true
  }
  return { doc: next, changed }
}

// ------------------------------------------------------------ path helpers

function normalizeForCompare(input) {
  let resolved = path.win32.resolve(input)
  resolved = resolved.replace(/[\\/]+$/, '')
  if (/^[A-Za-z]:$/.test(resolved)) resolved += '\\'
  return resolved.toLowerCase()
}

/** True when `a` and `b` are the same path or one contains the other. */
export function isNestedPath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const x = normalizeForCompare(a)
  const y = normalizeForCompare(b)
  if (x === y) return true
  const xs = x.endsWith('\\') ? x : x + '\\'
  const ys = y.endsWith('\\') ? y : y + '\\'
  return x.startsWith(ys) || y.startsWith(xs)
}

function isFilesystemRoot(p) {
  return /^[A-Za-z]:[\\/]?$/.test(p)
    || p === '/' || p === '\\'
    || /^\\\\[^\\]+\\[^\\]+\\?$/.test(p)
    || /^[A-Za-z]:\\$/.test(p)
}

export function validateShareRoot(root, existingRoots = []) {
  if (typeof root !== 'string' || root.trim() === '') return { ok: false, error: 'a directory path is required' }
  const raw = root.trim()
  const absolute = /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\') || raw.startsWith('/')
  if (!absolute) return { ok: false, error: 'the path must be absolute' }
  if (isFilesystemRoot(raw)) return { ok: false, error: 'a filesystem root cannot be shared' }
  let real
  try {
    real = fs.realpathSync.native(raw)
  } catch {
    return { ok: false, error: 'the directory does not exist' }
  }
  let stat
  try {
    stat = fs.statSync(real)
  } catch {
    return { ok: false, error: 'the directory cannot be read' }
  }
  if (!stat.isDirectory()) return { ok: false, error: 'the path is not a directory' }
  if (isFilesystemRoot(real)) return { ok: false, error: 'a filesystem root cannot be shared' }
  for (const existing of existingRoots) {
    if (typeof existing !== 'string' || existing === '') continue
    let other = existing
    try {
      other = fs.realpathSync.native(existing)
    } catch {
      // A missing existing share still blocks a duplicate registration by path.
    }
    if (isNestedPath(real, other)) return { ok: false, error: `the directory overlaps an existing share (${other})` }
  }
  return { ok: true, realPath: real }
}

function rootOf(p) {
  const unc = /^(\\\\[^\\]+\\[^\\]+)(\\|$)/.exec(p)
  if (unc) return unc[1]
  const drive = /^([A-Za-z]:[\\/]?)/.exec(p)
  if (drive) return drive[1].replace(/[\\/]*$/, '\\')
  if (p.startsWith('/')) return '/'
  return null
}

/**
 * A *candidate* common parent for a group's workspaces. Never guesses:
 * returns null across drives/UNC shares, when the only common directory is a
 * filesystem root, or when the candidate does not exist.
 */
export function commonParentCandidate(paths) {
  const list = (Array.isArray(paths) ? paths : []).filter((entry) => typeof entry === 'string' && entry.trim() !== '')
  if (list.length === 0) return null
  const absolute = list.filter((entry) => /^[A-Za-z]:[\\/]/.test(entry) || entry.startsWith('\\\\') || entry.startsWith('/'))
  if (absolute.length !== list.length) return null
  if (absolute.length === 1) {
    // A single workspace's candidate parent is its containing directory; the
    // workspace itself (or a filesystem root) is never offered as the share.
    const parent = path.dirname(absolute[0])
    if (parent === absolute[0] || isFilesystemRoot(parent)) return null
    try {
      if (!fs.statSync(parent).isDirectory()) return null
      return fs.realpathSync.native(parent)
    } catch {
      return null
    }
  }
  const roots = absolute.map(rootOf)
  if (roots.some((root) => root === null)) return null
  const root = roots[0]
  if (roots.some((other) => other.toLowerCase() !== root.toLowerCase())) return null
  const spill = (entry) => entry.slice(root.length).split(/[\\/]+/).filter(Boolean)
  const parts = absolute.map(spill)
  const common = []
  for (let i = 0; i < parts[0].length; i += 1) {
    const segment = parts[0][i]
    if (parts.every((entry) => entry.length > i && entry[i].toLowerCase() === segment.toLowerCase())) common.push(segment)
    else break
  }
  if (common.length === 0) return null
  const candidate = root.endsWith('\\') || root === '/' ? root + common.join(path.sep) : root + path.sep + common.join(path.sep)
  if (isFilesystemRoot(candidate)) return null
  try {
    if (!fs.statSync(candidate).isDirectory()) return null
    return fs.realpathSync.native(candidate)
  } catch {
    return null
  }
}

// ----------------------------------------------------- legacy v1 projection

/** Project v2 back into the v1 shape old callers and tests expect. */
export function projectLegacy(doc) {
  const organized = organize(doc)
  const members = {}
  for (const [shareId, member] of Object.entries(organized.members)) {
    if (member.groupId) members[shareId] = { group: member.groupId, order: 0 }
  }
  for (const [workspaceId, member] of Object.entries(organized.workspaceMembers)) {
    if (member.groupId) members[workspaceId] = { group: member.groupId, order: 0 }
  }
  return {
    version: 1,
    groups: organized.groups.map((group) => ({
      id: group.id,
      title: group.title,
      color: group.color ?? null,
      icon: group.icon ?? null,
      order: group.order ?? 0,
      collapsed: Boolean(group.collapsed),
      parentId: group.parentId ?? null,
    })),
    members,
    view: clone(doc?.view ?? {}),
    updatedAt: doc?.updatedAt ?? iso(0),
  }
}

/**
 * Apply the legacy `savePartitions({groups, members, view})` patch onto v2.
 * Groups given as an array replace the surviving groups; members are assigned
 * by shareId when the key names a share, otherwise as local workspace members.
 */
export function applyLegacyPatch(doc, patch, { deviceId, now } = {}) {
  let next = normalizeV2(doc, deviceId)
  if (Array.isArray(patch.groups)) {
    const patchIds = []
    for (const incoming of patch.groups) {
      if (!incoming || typeof incoming !== 'object') continue
      const title = String(incoming.title ?? '').trim()
      if (incoming.id && next.groups[incoming.id]) {
        patchIds.push(incoming.id)
        const current = next.groups[incoming.id]
        const order = Number.isFinite(incoming.order) ? incoming.order : current.order
        if (current.title !== title || (incoming.color ?? null) !== (current.color ?? null) || order !== current.order) {
          const { lamport, rev, updatedAt } = bump(next, deviceId, now)
          next.lamport = lamport
          next.updatedAt = updatedAt
          next.groups[incoming.id] = { ...current, title: title || current.title, color: incoming.color ?? current.color, order, deleted: false, origin: { kind: 'local', key: current.origin?.key ?? null }, rev, updatedAt }
        }
      } else {
        const created = addGroup(next, incoming, { deviceId, now })
        if (created.ok) {
          next = created.doc
          // Keep the caller's id when it is free so that members referencing it
          // in the same patch resolve; otherwise fall back to the generated id.
          const wanted = typeof incoming.id === 'string' && incoming.id !== '' ? incoming.id : null
          if (wanted && wanted !== created.groupId && !next.groups[wanted]) {
            const group = next.groups[created.groupId]
            delete next.groups[created.groupId]
            next.groups[wanted] = { ...group, id: wanted }
            patchIds.push(wanted)
          } else {
            patchIds.push(created.groupId)
          }
        }
      }
    }
    // Legacy semantics: groups omitted from a replacement list are deleted.
    for (const group of Object.values(next.groups)) {
      if (group.deleted || patchIds.includes(group.id)) continue
      const res = deleteGroup(next, group.id, { deviceId, now })
      if (res.ok) next = res.doc
    }
  }
  if (patch.members && typeof patch.members === 'object') {
    const seen = new Set()
    for (const [key, member] of Object.entries(patch.members)) {
      if (!member || typeof member !== 'object') continue
      seen.add(key)
      const groupId = member.group === null || member.group === undefined ? null : String(member.group)
      if (groupId !== null && !resolveGroup(next, groupId)) return { ok: false, error: `savePartitions: no group '${groupId}'` }
      const isShare = Object.hasOwn(next.members, key) || key.startsWith('share:')
      const plainKey = key.startsWith('share:') ? key.slice(6) : key
      const res = isShare ? assignShare(next, plainKey, groupId, { deviceId, now }) : assignWorkspace(next, key, groupId, { deviceId, now })
      if (res.ok) next = res.doc
    }
    for (const [shareId, member] of Object.entries(next.members)) {
      if (member.deleted || member.groupId === null) continue
      if (!seen.has(shareId) && !seen.has('share:' + shareId)) {
        const res = assignShare(next, shareId, null, { deviceId, now, source: member.source ?? 'local' })
        if (res.ok) next = res.doc
      }
    }
    for (const [workspaceId, member] of Object.entries(next.workspaceMembers)) {
      if (member.deleted || member.groupId === null) continue
      if (!seen.has(workspaceId)) {
        const res = assignWorkspace(next, workspaceId, null, { deviceId, now, source: member.source ?? 'local' })
        if (res.ok) next = res.doc
      }
    }
  }
  if (patch.view && typeof patch.view === 'object') next.view = { ...next.view, ...clone(patch.view) }
  next.updatedAt = iso(now)
  return { ok: true, doc: next }
}
