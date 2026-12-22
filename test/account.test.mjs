import assert from 'node:assert/strict'
import test from 'node:test'
import { accountFingerprint, clearAccountCache, currentAccountId, getAccountInfo, judgeFingerprint } from '../src/account.js'

const ctxWith = (account) => ({ get: (name) => (name === 'deepseekAccount' ? account : undefined) })

test('the fingerprint is derived from the account and the code, and is stable', () => {
  const a = accountFingerprint({ userId: 'user-1', code: 'code-1' })
  const b = accountFingerprint({ userId: 'user-1', code: 'code-1' })
  assert.equal(a, b)
  assert.match(a, /^[0-9a-f]{64}$/)
})

test('different accounts or different codes produce different fingerprints', () => {
  const base = accountFingerprint({ userId: 'user-1', code: 'code-1' })
  assert.notEqual(base, accountFingerprint({ userId: 'user-2', code: 'code-1' }))
  assert.notEqual(base, accountFingerprint({ userId: 'user-1', code: 'code-2' }))
})

test('the account id itself never appears in the fingerprint', () => {
  const digest = accountFingerprint({ userId: 'alice@example.com', code: 'secret-code' })
  assert.equal(digest.includes('alice'), false)
  assert.equal(digest.includes('example'), false)
})

test('a missing account or code yields no fingerprint', () => {
  assert.equal(accountFingerprint({ userId: '', code: 'c' }), null)
  assert.equal(accountFingerprint({ userId: 'u', code: '' }), null)
  assert.equal(accountFingerprint({}), null)
})

test('judgeFingerprint passes when the check is off', () => {
  const verdict = judgeFingerprint({ required: false, expected: null, received: null })
  assert.equal(verdict.allowed, true)
  assert.equal(verdict.matched, null)
})

test('judgeFingerprint requires a fingerprint on both sides when enabled', () => {
  const unsigned = judgeFingerprint({ required: true, expected: null, received: 'abc' })
  assert.equal(unsigned.allowed, false)
  assert.match(unsigned.reason, /no DeepSeek account identity/)

  const silentPeer = judgeFingerprint({ required: true, expected: 'abc', received: null })
  assert.equal(silentPeer.allowed, false)
  assert.match(silentPeer.reason, /did not send/)
})

test('judgeFingerprint accepts a match and refuses a mismatch', () => {
  const match = judgeFingerprint({ required: true, expected: 'abc', received: 'abc' })
  assert.equal(match.allowed, true)
  assert.equal(match.matched, true)

  const mismatch = judgeFingerprint({ required: true, expected: 'abc', received: 'def' })
  assert.equal(mismatch.allowed, false)
  assert.match(mismatch.reason, /different accounts/)
})

test('signed out is distinguished from an unavailable account service', async () => {
  clearAccountCache()
  const signedOut = await getAccountInfo(ctxWith({ getState: async () => ({ status: 'signed-out' }) }))
  assert.deepEqual(signedOut, { available: true, signedIn: false, userId: null, name: null, contact: null, status: 'signed-out', hasIdentity: false })

  const unavailable = await getAccountInfo({ get: () => undefined })
  assert.deepEqual(unavailable, { available: false, signedIn: false, userId: null, name: null, contact: null, status: 'unavailable', hasIdentity: false })
})

test('a signed-in account is detected through getState and its identity is resolved', async () => {
  clearAccountCache()
  let profileCalls = 0
  const account = {
    getState: async () => ({ status: 'credential-stored' }),
    getDeviceIdentity: async () => ({ userId: null }),
    getPlatformSession: async () => ({ userId: null }),
    getProfile: async (client) => {
      profileCalls += 1
      assert.equal(typeof client.version, 'string')
      assert.equal(typeof client.timezoneOffsetSeconds, 'number')
      return { status: 'ready', value: { id: 'user-9', name: 'Kyoki', contact: '138****0000' } }
    },
  }
  const sharedCtx = ctxWith(account)
  const info = await getAccountInfo(sharedCtx, { force: true })
  assert.equal(info.available, true)
  assert.equal(info.signedIn, true)
  assert.equal(info.userId, 'user-9', 'profile id used when the session identity is not cached yet')
  assert.equal(info.name, 'Kyoki')
  assert.equal(info.contact, '138****0000')
  assert.equal(profileCalls, 1, 'getProfile is only called when the id is still missing')
  // Cached identity avoids another profile network call.
  const cached = await getAccountInfo(sharedCtx)
  assert.equal(cached.userId, 'user-9')
  assert.equal(profileCalls, 1)
})

test('profile failure still reports signed-in with whatever identity is known', async () => {
  clearAccountCache()
  const account = {
    getState: async () => ({ status: 'credential-stored' }),
    getDeviceIdentity: async () => ({ userId: 'user-device' }),
    getPlatformSession: async () => ({ userId: 'user-device' }),
    getProfile: async () => ({ status: 'failed' }),
  }
  const info = await getAccountInfo(ctxWith(account), { force: true })
  assert.equal(info.signedIn, true)
  assert.equal(info.userId, 'user-device')
  assert.equal(info.name, null)
})

test('currentAccountId and degraded services never throw', async () => {
  clearAccountCache()
  const signedIn = ctxWith({ getState: async () => ({ status: 'credential-stored' }), getPlatformSession: async () => ({ userId: 'user-1' }) })
  assert.equal(await currentAccountId(signedIn), 'user-1')

  const throwing = { get: () => { throw new Error('service unavailable') } }
  assert.equal(await currentAccountId(throwing), null)

  clearAccountCache()
  const broken = ctxWith({ getState: async () => { throw new Error('boom') } })
  const info = await getAccountInfo(broken, { force: true })
  assert.equal(info.signedIn, false)
})

test('account status distinguishes identity-missing, timeout and service errors', async () => {
  clearAccountCache()
  const missing = await getAccountInfo(ctxWith({ getState: async () => ({ status: 'credential-stored' }), getPlatformSession: async () => ({}), getProfile: async () => ({ status: 'failed' }) }), { force: true })
  assert.equal(missing.status, 'identity-missing')
  assert.equal(missing.signedIn, true)
  assert.equal(missing.hasIdentity, false)

  const slow = await getAccountInfo(ctxWith({ getState: () => new Promise(() => {}) }), { force: true, timeoutMs: 20 })
  assert.equal(slow.status, 'timeout')
  assert.equal(slow.hasIdentity, false)

  const error = await getAccountInfo(ctxWith({ getState: async () => { throw new Error('boom') } }), { force: true })
  assert.equal(error.status, 'error')
})
