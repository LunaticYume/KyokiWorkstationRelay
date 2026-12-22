import path from 'node:path'

/** Local-only per-peer mapping profiles. Nothing here is published verbatim. */
export function normalizeMappingsDoc(doc) {
  const base = doc && typeof doc === 'object' ? doc : {}
  return {
    ...base,
    pending: Array.isArray(base.pending) ? base.pending : [],
    peerOffers: base.peerOffers && typeof base.peerOffers === 'object' ? base.peerOffers : {},
    profiles: base.profiles && typeof base.profiles === 'object' ? base.profiles : {},
  }
}

export function setProfilePatch(doc, peerId, patch) {
  const next = normalizeMappingsDoc(doc)
  const previousProfile = next.profiles[peerId] ?? { groups: {}, shares: {} }
  const profile = { ...previousProfile, groups: { ...(previousProfile.groups ?? {}) }, shares: { ...(previousProfile.shares ?? {}) } }
  next.profiles = { ...next.profiles, [peerId]: profile }
  if (patch.remoteGroupId) {
    const id = String(patch.remoteGroupId)
    const previous = profile.groups[id] ?? {}
    profile.groups[id] = {
      ...previous,
      ...(patch.localGroupId !== undefined ? { localGroupId: patch.localGroupId || null } : {}),
      ...(patch.aliasMode !== undefined ? { aliasMode: patch.aliasMode === 'remote' ? 'remote' : 'local' } : {}),
      ...(patch.aliasLabel !== undefined ? { aliasLabel: typeof patch.aliasLabel === 'string' && patch.aliasLabel.trim() !== '' ? patch.aliasLabel.trim() : null } : {}),
    }
  }
  if (patch.remoteShareId) {
    const id = String(patch.remoteShareId)
    const previous = profile.shares[id] ?? { status: 'pending' }
    profile.shares[id] = {
      ...previous,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.localShareId !== undefined ? { localShareId: patch.localShareId || null } : {}),
      ...(patch.localWorkspaceId !== undefined ? { localWorkspaceId: patch.localWorkspaceId || null } : {}),
      ...(patch.localGroupId !== undefined ? { localGroupId: patch.localGroupId || null } : {}),
      ...(patch.relativeDir !== undefined ? { relativeDir: patch.relativeDir } : {}),
      ...(patch.leafName !== undefined ? { leafName: patch.leafName } : {}),
    }
  }
  return next
}

export function isSafeRelativeDir(value) {
  if (value === '' || value === undefined || value === null) return true
  if (typeof value !== 'string' || value.length > 500) return false
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (normalized === '') return true
  if (/^[A-Za-z]:/.test(normalized) || normalized.startsWith('/') || normalized.includes('\0')) return false
  return !normalized.split('/').some((part) => part === '' || part === '.' || part === '..')
}

function normalizeRelative(value) {
  return (value || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/**
 * Build path-free offers for paired devices: relative directory inside the
 * share root, the real physical leaf name and display title. No absolute path
 * or local workspace id crosses this boundary.
 */
export function buildWorkspaceOffers({ shares = [], workspaces = [], groupOf = () => null }) {
  const offers = []
  for (const share of shares) {
    if (!share || typeof share.shareId !== 'string' || typeof share.rootPath !== 'string') continue
    const root = path.resolve(share.rootPath)
    for (const workspace of workspaces) {
      if (!workspace || typeof workspace.path !== 'string') continue
      const relative = path.relative(root, path.resolve(workspace.path))
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue
      const relativeDir = normalizeRelative(relative.split(path.sep).join('/'))
      if (!isSafeRelativeDir(relativeDir)) continue
      const leafName = path.basename(workspace.path)
      if (!leafName || leafName === '.' || leafName === '..' || /[\\/\0]/.test(leafName)) continue
      offers.push({
        shareId: share.shareId, groupId: groupOf(workspace.id) || null,
        relativeDir, leafName, displayTitle: workspace.title || leafName,
      })
    }
  }
  return offers
}
