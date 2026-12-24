import path from 'node:path'

/**
 * Identifiers that become local storage path segments (shareId, peerId).
 * Keep the accepted form narrow: a leading alphanumeric, then letters, digits,
 * dots, underscores or dashes. `..` is refused even inside a longer name so a
 * crafted value can never act as a traversal segment on any platform.
 */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export function isSafeId(value) {
  return typeof value === 'string' && SAFE_ID.test(value) && !value.includes('..')
}

/**
 * Resolve segments below base and refuse anything that escapes it. Returns the
 * absolute child path, or null when the joined result is base itself or lies
 * outside base (including absolute segments and `..` traversal).
 */
export function safeChildPath(base, ...segments) {
  if (typeof base !== 'string' || base === '') return null
  const root = path.resolve(base)
  const target = path.resolve(root, ...segments)
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
  const fold = process.platform === 'win32' ? (text) => text.toLowerCase() : (text) => text
  return fold(target).startsWith(fold(rootWithSep)) ? target : null
}
