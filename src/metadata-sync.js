import { isSafeId } from './ids.js'

/**
 * Workspace and partition metadata, shared between devices.
 *
 * The one rule that shapes this module: **a path belongs to a device**. Two
 * machines reach the same project at different absolute paths (`E:\Work\proj`
 * vs `/home/me/proj` vs `\\wsl$\Ubuntu\home\me\proj`), so `rootPath` is never
 * transmitted and never merged. What crosses the wire is only the identity and
 * the presentation of a share: its id, title, direction, tree rules and enabled
 * flag — everything a peer can meaningfully agree on.
 *
 * A share that arrives from a peer with an id this device has never mapped
 * becomes a *pending mapping*: it is surfaced for the user to point at a local
 * directory, and stays inert until they do. Nothing is written into a guessed
 * path.
 */

export function emptyRemoteMeta(deviceId = null) {
  return { version: 1, deviceId, at: 0, partitions: { groups: [], members: {} }, shares: [] }
}

/** What one device publishes: no paths, no tokens, no peers. */
export function publishedMeta({ deviceId, partitions, shares, at = Date.now() }) {
  return {
    version: 1,
    deviceId,
    at,
    partitions: {
      groups: (partitions?.groups ?? []).map((group) => ({
        id: group.id,
        title: group.title ?? '',
        color: group.color ?? null,
        order: group.order ?? 0,
        collapsed: Boolean(group.collapsed),
      })),
      members: Object.fromEntries(
        Object.entries(partitions?.members ?? {}).map(([key, member]) => ([key, {
          group: member?.group ?? null,
          order: member?.order ?? 0,
        }])),
      ),
    },
    shares: (shares ?? []).map((share) => ({
      shareId: share.shareId,
      title: share.title,
      mode: share.mode,
      syncEnabled: share.syncEnabled !== false,
      rules: share.rules ?? {},
      updatedAt: share.updatedAt ?? 0,
      // Deliberately absent: rootPath, workspaceId, peers, createdAt.
    })),
  }
}

/**
 * Merge a peer's partition document into this device's.
 *
 * Groups and members are unioned by id: a grouping that only exists on the peer
 * is adopted, and a field that differs is taken from whichever document was
 * written later. The local `view` (collapsed state, density) is presentation and
 * stays local.
 */
export function mergePartitions(local, remote) {
  const base = { version: 1, groups: [], members: {}, view: {}, updatedAt: 0, ...(local ?? {}) }
  if (!remote || typeof remote !== 'object') return { doc: base, changed: false }

  const remoteIsNewer = (remote.at ?? 0) > (local?.updatedAt ?? 0)
  const groups = new Map()
  for (const group of base.groups ?? []) groups.set(group.id, group)
  let changed = false
  for (const group of remote.groups ?? []) {
    if (!group || typeof group.id !== 'string') continue
    const current = groups.get(group.id)
    if (!current) {
      groups.set(group.id, { ...group })
      changed = true
      continue
    }
    if (remoteIsNewer && (current.title !== group.title || current.color !== group.color || current.order !== group.order)) {
      groups.set(group.id, { ...current, ...group })
      changed = true
    }
  }

  const members = { ...(base.members ?? {}) }
  for (const [key, member] of Object.entries(remote.members ?? {})) {
    const current = members[key]
    if (!current) {
      members[key] = { ...member }
      changed = true
      continue
    }
    if (remoteIsNewer && current.group !== member.group) {
      members[key] = { ...current, ...member }
      changed = true
    }
  }

  return {
    doc: {
      ...base,
      groups: [...groups.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
      members,
      updatedAt: changed ? Date.now() : base.updatedAt,
    },
    changed,
  }
}

/**
 * Merge a peer's share descriptors into this device's shares.
 *
 * Existing shares keep their own `rootPath`; only the shared fields follow the
 * newer document. Unmapped share ids are returned, not created.
 *
 * @returns `{ shares, changed, pending }` where `pending` holds
 *   `{ shareId, title, mode, fromPeerId, fromDevice }`.
 */
export function mergeShares(localShares, remote, { fromPeerId = null } = {}) {
  const shares = (localShares ?? []).map((share) => ({ ...share }))
  const byId = new Map(shares.map((share, index) => [share.shareId, index]))
  const pending = []
  let changed = false

  for (const remoteShare of remote?.shares ?? []) {
    if (!remoteShare || typeof remoteShare.shareId !== 'string' || !isSafeId(remoteShare.shareId)) continue
    const index = byId.get(remoteShare.shareId)
    if (index === undefined) {
      pending.push({
        shareId: remoteShare.shareId,
        title: remoteShare.title ?? remoteShare.shareId,
        mode: remoteShare.mode ?? 'send-receive',
        fromPeerId,
        fromDevice: remote?.deviceId ?? null,
        at: Date.now(),
      })
      continue
    }
    const current = shares[index]
    const remoteIsNewer = (remoteShare.updatedAt ?? 0) > (current.updatedAt ?? 0)
    if (!remoteIsNewer) continue
    const next = {
      ...current,
      // rootPath and workspaceId stay exactly as this device resolved them.
      title: typeof remoteShare.title === 'string' && remoteShare.title !== '' ? remoteShare.title : current.title,
      mode: typeof remoteShare.mode === 'string' ? remoteShare.mode : current.mode,
      syncEnabled: remoteShare.syncEnabled === undefined ? current.syncEnabled : remoteShare.syncEnabled !== false,
      rules: remoteShare.rules && typeof remoteShare.rules === 'object' ? { ...remoteShare.rules } : current.rules,
      updatedAt: remoteShare.updatedAt ?? current.updatedAt,
    }
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      shares[index] = next
      changed = true
    }
  }

  return { shares, changed, pending }
}

/**
 * Fold a fresh batch of pending mappings into the stored list.
 *
 * An entry that this device has since mapped (or the peer no longer offers) is
 * dropped; the same id from a different peer replaces the older offer so the
 * list shows the freshest source.
 */
export function reconcileMappings(existing, incoming, liveShareIds) {
  const live = new Set(liveShareIds ?? [])
  const byId = new Map()
  for (const entry of existing ?? []) {
    if (!entry || !isSafeId(entry.shareId) || live.has(entry.shareId)) continue
    byId.set(entry.shareId, entry)
  }
  for (const entry of incoming ?? []) {
    if (!entry || !isSafeId(entry.shareId) || live.has(entry.shareId)) continue
    byId.set(entry.shareId, entry)
  }
  return [...byId.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
}
