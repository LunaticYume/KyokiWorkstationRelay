import fs from 'node:fs'
import path from 'node:path'

/**
 * Durable plugin-owned documents under <DSH_HOME>/storages/kyoki-workstation-relay.
 * Every write is atomic: a sibling `.tmp` file followed by rename, so a crash
 * never leaves a half-written document (same convention as other DSH plugins).
 */

const DEFAULTS = {
  partitions: () => ({ version: 1, groups: [], members: {}, view: {}, updatedAt: 0 }),
  shares: () => ({ version: 1, shares: [], updatedAt: 0 }),
  peers: () => ({ version: 1, peers: [], updatedAt: 0 }),
  mappings: () => ({ version: 1, pending: [], updatedAt: 0 }),
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const value = JSON.parse(raw)
    if (value && typeof value === 'object') return value
  } catch {
    // Missing or malformed documents fall back to defaults; a malformed one is
    // quarantined so the user can inspect it instead of losing it silently.
    try {
      if (fs.existsSync(file)) fs.renameSync(file, file + '.broken-' + Date.now())
    } catch { /* best effort */ }
  }
  return fallback()
}

function writeJsonAtomic(file, value) {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
  fs.renameSync(tmp, file)
}

export function createMetastore(root) {
  fs.mkdirSync(root, { recursive: true })
  const file = (kind) => path.join(root, kind + '.json')

  function read(kind) {
    return readJson(file(kind), DEFAULTS[kind])
  }
  function write(kind, doc) {
    const next = { ...doc, updatedAt: Date.now() }
    writeJsonAtomic(file(kind), next)
    return next
  }

  return {
    root,
    readPartitions: () => read('partitions'),
    writePartitions: (doc) => write('partitions', doc),
    readShares: () => read('shares'),
    writeShares: (doc) => write('shares', doc),
    readPeers: () => read('peers'),
    writePeers: (doc) => write('peers', doc),
    readMappings: () => read('mappings'),
    writeMappings: (doc) => write('mappings', doc),
  }
}

/** `<DSH_HOME>/storages/<plugin>`, with `DSH_HOME` falling back to `~/.dsh`. */
export function storageRoot(env = process.env, homedir = () => '') {
  const explicit = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const home = explicit !== '' ? explicit : path.join(homedir() || process.cwd(), '.dsh')
  return path.join(home, 'storages', 'kyoki-workstation-relay')
}
