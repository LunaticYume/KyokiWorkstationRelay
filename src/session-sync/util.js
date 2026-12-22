import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

/** Shared helpers for the session-sync core: errors, canonical JSON, safe paths, atomic writes. */

export const BUNDLE_SCHEMA = 'kyoki.session-bundle/v1'
export const SESSION_FORMAT = 4
export const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/
export const HEX64_RE = /^[0-9a-f]{64}$/

/** Error carrying a stable machine-readable `code` plus optional details. */
export class SessionSyncError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'SessionSyncError'
    this.code = code
    Object.assign(this, extra)
  }
}

export function syncError(code, message, extra) {
  return new SessionSyncError(code, message, extra)
}

/** Session ids become directory names, so only a conservative character set is allowed. */
export function isValidSessionId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 200 && SESSION_ID_RE.test(id) && id !== '.' && id !== '..'
}

export function assertSessionId(id, label = 'sessionId') {
  if (!isValidSessionId(id)) {
    throw syncError('INVALID_SESSION_ID', `invalid ${label}: ${String(id)}`, { [label]: id })
  }
  return id
}

/** Stable JSON: object keys sorted, `undefined` object members dropped, arrays like JSON.stringify. */
export function canonicalJson(value) {
  return canonicalize(value, new Set())
}

function canonicalize(value, stack) {
  if (value === null) return 'null'
  const type = typeof value
  if (type === 'string' || type === 'boolean') return JSON.stringify(value)
  if (type === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (type === 'undefined' || type === 'function' || type === 'symbol') return 'null'
  if (type === 'bigint') throw syncError('INVALID_JSON', 'BigInt is not JSON-serializable')
  if (type !== 'object') throw syncError('INVALID_JSON', `unsupported value type: ${type}`)
  if (typeof value.toJSON === 'function') return canonicalize(value.toJSON(), stack)
  if (stack.has(value)) throw syncError('INVALID_JSON', 'circular structure is not JSON-serializable')
  stack.add(value)
  try {
    if (Array.isArray(value)) {
      const parts = value.map((item) => canonicalize(item, stack))
      return `[${parts.join(',')}]`
    }
    const keys = Object.keys(value)
      .filter((key) => {
        const item = value[key]
        return item !== undefined && typeof item !== 'function' && typeof item !== 'symbol'
      })
      .sort()
    const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key], stack)}`)
    return `{${parts.join(',')}}`
  } finally {
    stack.delete(value)
  }
}

/** Deep copy of plain JSON data (drops undefined members, like a JSON round trip). */
export function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** Normalise a timestamp (number, Date, ISO string or undefined) to an ISO string. */
export function isoNow(now) {
  const date = now === undefined || now === null ? new Date() : new Date(now)
  if (Number.isNaN(date.getTime())) throw syncError('INVALID_TIME', `invalid time: ${String(now)}`)
  return date.toISOString()
}

export function randomId(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex')
}

export function newUuid() {
  return crypto.randomUUID()
}

export function isPathInside(rootAbs, candidateAbs) {
  const rel = path.relative(rootAbs, candidateAbs)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/** Resolve a path relative to a root and refuse anything that escapes it. */
export function resolveInside(rootAbs, ...segments) {
  const root = path.resolve(rootAbs)
  const resolved = path.resolve(root, ...segments)
  if (!isPathInside(root, resolved)) {
    throw syncError('PATH_ESCAPE', `path escapes its root: ${segments.join('/')}`)
  }
  return resolved
}

export async function pathExists(target) {
  try {
    await fsp.lstat(target)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false
    throw error
  }
}

export async function removeDir(target) {
  await fsp.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
}

/** Write JSON through a sibling temp file + rename so readers never see a half-written file. */
export async function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp-${randomId(4)}`
  const text = `${JSON.stringify(data, null, 2)}\n`
  let handle
  try {
    handle = await fsp.open(tmp, 'w')
    await handle.writeFile(text, 'utf8')
    await handle.sync().catch(() => {})
    await handle.close()
    handle = null
    await fsp.rename(tmp, file)
  } catch (error) {
    if (handle) await handle.close().catch(() => {})
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

/** Read and parse a JSON file, mapping failures to a coded error. */
export async function readJsonFile(file, code, label = path.basename(file)) {
  let text
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (error) {
    throw syncError(code, `cannot read ${label}: ${error?.message ?? error}`, { cause: error, file })
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw syncError(code, `${label} is not valid JSON`, { cause: error, file })
  }
}
