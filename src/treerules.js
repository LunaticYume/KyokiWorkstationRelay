/**
 * Hierarchical sync rules for one share: parent-child-grandchild at any depth.
 * Rules are stored as a flat map of posix-style relative directory paths to a
 * mode; the effective mode of a path resolves along its ancestor chain, the
 * nearest non-`inherit` ancestor winning. The root default is `include`.
 */

export const RULE_MODES = ['inherit', 'include', 'exclude', 'pause']

export function normalizeRel(input) {
  if (typeof input !== 'string') return ''
  let p = input.replace(/\\/g, '/').replace(/\/+/g, '/').trim()
  if (p === '.' || p === '/') return ''
  p = p.replace(/^\/+/, '').replace(/\/+$/, '')
  // Reject traversal outright: rules never point outside the share root.
  if (p.split('/').some((seg) => seg === '..')) return ''
  return p
}

export function isValidRuleMode(mode) {
  return RULE_MODES.includes(mode)
}

/** Effective mode for `relpath` under `rules`; ancestors chain from root down. */
export function resolveMode(rules, relpath) {
  return resolveWithSource(rules, relpath).mode
}

/**
 * Like resolveMode, but also reports where the effective rule came from:
 * `self` (an exact entry on this path), `ancestor` (a nearer-or-far parent),
 * or `default` (no entry anywhere in the chain; the root default applies).
 * The tree view needs the distinction to label inherited rules honestly.
 */
export function resolveWithSource(rules, relpath) {
  const table = rules && typeof rules === 'object' ? rules : {}
  let p = normalizeRel(relpath)
  for (;;) {
    const mode = table[p]
    if (typeof mode === 'string' && RULE_MODES.includes(mode) && mode !== 'inherit') {
      return { mode, source: p === normalizeRel(relpath) ? 'self' : 'ancestor', at: p }
    }
    if (p === '') return { mode: 'include', source: 'default', at: '' }
    const cut = p.lastIndexOf('/')
    p = cut === -1 ? '' : p.slice(0, cut)
  }
}

/** Whether a path participates in sync at all (exclude/pause both withhold it). */
export function isSyncable(rules, relpath) {
  const mode = resolveMode(rules, relpath)
  return mode === 'include'
}

/** Set or clear one rule; returns a new rules map (input is not mutated). */
export function setRule(rules, relpath, mode) {
  const key = normalizeRel(relpath)
  if (!isValidRuleMode(mode)) throw new Error(`treerules: unknown mode '${mode}'`)
  const next = { ...(rules || {}) }
  if (mode === 'inherit') delete next[key]
  else next[key] = mode
  return next
}

/**
 * Compact inherited-away entries so the stored document stays minimal.
 * Traversal keys are dropped rather than normalised to the root: a `../x` entry
 * must never become a rule that governs the share root.
 */
export function pruneRules(rules) {
  const next = {}
  for (const [key, mode] of Object.entries(rules || {})) {
    if (!isValidRuleMode(mode) || mode === 'inherit') continue
    if (String(key).split(/[\\/]/).some((seg) => seg === '..')) continue
    next[normalizeRel(key)] = mode
  }
  return next
}
