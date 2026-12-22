import { hashText } from './hash.js'

/**
 * "Same account" as an optional extra trust anchor for device pairing.
 *
 * There is no separate login: this reads the DeepSeek account already signed in
 * to DSH through the optional `deepseekAccount` service. The account id never
 * leaves the device — both sides derive `sha256(userId ‖ one-time code)` and
 * exchange only that digest, proving both devices use the same account without
 * disclosing which one. It never replaces the device token.
 */

export function accountFingerprint({ userId, code }) {
  if (typeof userId !== 'string' || userId === '') return null
  if (typeof code !== 'string' || code === '') return null
  return hashText(userId + '\u0000' + code)
}

let cache = { ctx: null, at: 0, info: null }
const DEFAULT_TIMEOUT_MS = 2500

/** Test hook: forget cached account state. */
export function clearAccountCache() {
  cache = { ctx: null, at: 0, info: null }
}

function clientMetadata() {
  return {
    version: '1.0.0',
    locale: 'zh-CN',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

/**
 * Resolve who is signed in to DSH right now.
 *
 * Returns `{ available, signedIn, userId, name, contact }`. `available:false`
 * means this host has no account service at all (e.g. a minimal host) — a
 * different situation from "signed out", and the UI must not call it "not
 * logged in". The profile lookup only runs when an id is still missing or the
 * caller asks for display details, so an idle page poll does not hit the
 * network.
 */
async function bounded(fn, timeoutMs) {
  let timer
  try {
    const value = await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('account lookup timed out'), { code: 'ACCOUNT_TIMEOUT' })), timeoutMs)
        if (typeof timer.unref === 'function') timer.unref()
      }),
    ])
    return { ok: true, value }
  } catch (error) {
    return { ok: false, timedOut: error?.code === 'ACCOUNT_TIMEOUT', error }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function getAccountInfo(ctx, { force = false, withProfile = false, now = Date.now(), ttlMs = 60_000, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!force && !withProfile && cache.ctx === ctx && cache.info && now - cache.at < ttlMs) return cache.info
  const deadline = Date.now() + timeoutMs
  const remaining = () => Math.max(1, deadline - Date.now())
  let account = null
  try {
    account = ctx.get('deepseekAccount') ?? null
  } catch {
    account = null
  }
  if (!account || typeof account.getState !== 'function') {
    return { available: false, signedIn: false, userId: null, name: null, contact: null, status: 'unavailable', hasIdentity: false }
  }
  const stateResult = await bounded(() => account.getState(), remaining())
  if (!stateResult.ok) {
    return {
      available: true, signedIn: false, userId: null, name: null, contact: null,
      status: stateResult.timedOut ? 'timeout' : 'error', hasIdentity: false,
    }
  }
  const state = stateResult.value
  if (state?.status === 'signed-out') {
    const info = { available: true, signedIn: false, userId: null, name: null, contact: null, status: 'signed-out', hasIdentity: false }
    cache = { ctx, at: now, info }
    return info
  }
  if (state?.status !== 'credential-stored') {
    return { available: true, signedIn: false, userId: null, name: null, contact: null, status: 'error', hasIdentity: false }
  }

  let userId = null
  let name = null
  let contact = null
  let timedOut = false
  const identityResult = typeof account.getDeviceIdentity === 'function' ? await bounded(() => account.getDeviceIdentity(), remaining()) : { ok: false }
  if (identityResult.ok && typeof identityResult.value?.userId === 'string' && identityResult.value.userId !== '') userId = identityResult.value.userId
  else if (identityResult.timedOut) timedOut = true
  const sessionResult = typeof account.getPlatformSession === 'function' ? await bounded(() => account.getPlatformSession(), remaining()) : { ok: false }
  if (userId === null && sessionResult.ok && typeof sessionResult.value?.userId === 'string' && sessionResult.value.userId !== '') userId = sessionResult.value.userId
  else if (sessionResult.timedOut) timedOut = true

  if (typeof account.getProfile === 'function' && (userId === null || withProfile)) {
    const profileResult = await bounded(() => account.getProfile(clientMetadata()), remaining())
    if (profileResult.ok && profileResult.value?.status === 'ready' && profileResult.value.value) {
      const profile = profileResult.value
      if (userId === null && typeof profile.value.id === 'string' && profile.value.id !== '') userId = profile.value.id
      name = profile.value.name ?? null
      contact = profile.value.contact ?? null
    } else if (profileResult.timedOut) timedOut = true
  }
  if (userId === null) {
    // getProfile may have populated the cached session identity as a side effect.
    const retry = typeof account.getPlatformSession === 'function' ? await bounded(() => account.getPlatformSession(), remaining()) : { ok: false }
    if (retry.ok && typeof retry.value?.userId === 'string' && retry.value.userId !== '') userId = retry.value.userId
    else if (retry.timedOut) timedOut = true
  }
  if (userId === null && timedOut) {
    return { available: true, signedIn: true, userId: null, name, contact, status: 'timeout', hasIdentity: false }
  }
  const info = { available: true, signedIn: true, userId, name, contact, status: userId ? 'ready' : 'identity-missing', hasIdentity: Boolean(userId) }
  cache = { ctx, at: now, info }
  return info
}

/** Back-compat helper: the stable account id, or null when unknown/signed out. */
export async function currentAccountId(ctx) {
  const info = await getAccountInfo(ctx)
  return info.userId ?? null
}

/**
 * Decide what a fingerprint result means for the connection.
 * @returns `{ allowed, reason, matched }`
 */
export function judgeFingerprint({ required, expected, received }) {
  if (!required) return { allowed: true, matched: null, reason: 'same-account check is off' }
  if (!expected) {
    return { allowed: false, matched: false, reason: 'this device has no DeepSeek account identity available, so it cannot prove the account' }
  }
  if (!received) {
    return { allowed: false, matched: false, reason: 'the peer did not send an account fingerprint' }
  }
  if (expected !== received) {
    return { allowed: false, matched: false, reason: 'the two devices are signed in to different accounts' }
  }
  return { allowed: true, matched: true, reason: 'both devices are signed in to the same account' }
}
