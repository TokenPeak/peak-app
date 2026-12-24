import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { apiConfig as memberContract } from '../src/api/apiConfig.ts'
import { ping } from '../src/api/memberApi.ts'
import { makeMemberSession } from '../src/memberSession.ts'

const origin = 'https://api.tokenpeak.online'
const launch = 'synthetic%2Bdata=one+two&x=%26'
const credential = 'synthetic-login-value'
const now = 1_750_000_000_000
const nowSec = Math.floor(now / 1000)
const domain = 'app.tokenpeak.online'
const binding = {
  address: '0:' + 'ab'.repeat(32),
  publicKey: 'ef'.repeat(32),
  proof: {
    timestamp: nowSec - 5, domain: { lengthBytes: domain.length, value: domain },
    payload: 'synthetic-nonce', signature: 'A'.repeat(85) + 'A==',
  },
}
const sampleLogin = {
  memberId: 100000, nickname: '旧昵称', avatar: null, token: credential, expiresAt: nowSec + 90,
}

function reply(data, code = 0) {
  return Response.json({ code, message: 'synthetic response', data })
}

function makeStorage() {
  const entries = new Map()
  return {
    getItem(key) { return entries.get(key) ?? null },
    setItem(key, value) { entries.set(key, String(value)) },
    removeItem(key) { entries.delete(key) },
  }
}

const settle = () => new Promise(setImmediate)

const originalFetch = globalThis.fetch
let calls
let localStore
let sendTelegram
let sendEmailCode
let sendEmailLogin
let sendTonChallenge
let sendTonLogin
let sendLogout
let sendMe
let sendPing

function telegramWindow(initData, platform) {
  if (arguments.length === 0) initData = launch
  if (arguments.length < 2) platform = 'synthetic'
  globalThis.window = {
    location: { protocol: 'https:', origin: 'https://app.tokenpeak.online' },
    addEventListener() {}, removeEventListener() {},
    Telegram: {
      WebApp: {
        platform, isVersionAtLeast: () => true,
        get initData() { return initData },
      },
    },
    localStorage: localStore,
  }
}

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  calls = []
  localStore = makeStorage()
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  globalThis.window = {
    location: { protocol: 'https:', origin: 'https://app.tokenpeak.online' },
    addEventListener() {}, removeEventListener() {},
    localStorage: localStore,
  }
  sendTelegram = () => reply(sampleLogin)
  sendEmailCode = () => reply(null)
  sendEmailLogin = () => reply(sampleLogin)
  sendTonChallenge = () => reply({ payload: 'synthetic-nonce', expiresAt: nowSec + 900 })
  sendTonLogin = () => reply(sampleLogin)
  sendLogout = () => reply(null)
  sendMe = () => reply({ memberId: 100000, nickname: sampleLogin.nickname, avatar: null, token: null, expiresAt: 0 })
  sendPing = () => reply(null)
  globalThis.fetch = async (request) => {
    calls.push(request)
    const path = new URL(request.url).pathname
    if (path === '/api/auth/telegram') return sendTelegram(request)
    if (path === '/api/auth/email/code') return sendEmailCode(request)
    if (path === '/api/auth/email/verify') return sendEmailLogin(request)
    if (path === '/api/auth/ton/challenge') return sendTonChallenge(request)
    if (path === '/api/auth/ton/verify') return sendTonLogin(request)
    if (path === '/api/auth/logout') return sendLogout(request)
    if (path === '/api/me') return sendMe(request)
    if (path === '/api/ping') return sendPing(request)
    return reply(null)
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  delete globalThis.window
  delete globalThis.document
})

const contract = {
  origin, appOrigin: 'https://app.tokenpeak.online', network: 'testnet', chain: '-3',
  domain, payloadField: 'payload',
  profileFields: ['memberId', 'nickname'],
  expiryMs: (value) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value * 1000 : null,
}

function setup(rules = contract) {
  const states = []
  const session = makeMemberSession(rules)
  const unmount = session.mount((state) => states.push(state))
  return { ...session, states, current: () => states.at(-1), unmount }
}

function checkRequest(request, path, method = 'POST') {
  assert.equal(request.url, origin + path)
  assert.equal(request.method, method)
  assert.equal(request.redirect, 'error')
  assert.equal(request.cache, 'no-store')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.referrerPolicy, 'no-referrer')
}

test('Telegram login reads launch data once, calls only the login endpoint and refuses a second login', async () => {
  let reads = 0
  telegramWindow()
  Object.defineProperty(globalThis.window.Telegram.WebApp, 'initData', {
    get() { reads++; return launch },
  })
  const session = setup()
  assert.equal(session.current().status, 'signedOut')
  const result = await session.loginTelegram()
  assert.equal(result.status, 'ready')
  assert.equal(reads, 1)
  assert.equal(calls.length, 1)
  checkRequest(calls[0], '/api/auth/telegram')
  assert.deepEqual([...calls[0].headers.keys()], ['content-type'])
  assert.equal(calls[0].headers.get('content-type'), 'application/json')
  assert.equal(await calls[0].text(), JSON.stringify({ initData: launch }))
  assert.deepEqual(session.states.map(({ status }) => status), ['signedOut', 'loading', 'ready'])
  // Email and Telegram logins ask for a wallet afterwards; a TON login and a restored session do not.
  assert.deepEqual(session.current(), {
    status: 'ready', nickname: sampleLogin.nickname, method: 'telegram', account: '', expiresAt: now + 90_000, needsWallet: true,
  })
  assert.equal(await session.loginTelegram(), null)
  assert.equal(calls.length, 1)
})

test('non-Telegram pages never read launch data or make requests', async () => {
  for (const platform of [undefined, null, '', ' ', 'unknown', 1]) {
    telegramWindow(launch, platform)
    const session = setup()
    await session.loginTelegram()
    assert.equal(session.current().status, 'outside')
  }
  delete globalThis.window.Telegram
  const session = setup()
  await session.loginTelegram()
  assert.equal(session.current().status, 'outside')
  assert.equal(calls.length, 0)
})

test('no credentials leave an unconfirmed contract', async () => {
  telegramWindow()
  for (const rules of [
    memberContract, {}, { ...contract, expiryMs: undefined },
    { ...contract, origin: 'http://api.tokenpeak.online' },
    { ...contract, origin: origin + '.invalid' }, { ...contract, origin: origin + '/other' },
  ]) {
    const session = setup(rules)
    assert.equal(session.current().status, 'unconfirmed')
    await session.loginTelegram()
    assert.equal(session.current().status, 'unconfirmed')
  }
  assert.equal(calls.length, 0)
})

test('missing or unreadable launch data cannot authenticate', async () => {
  for (const initData of [null, undefined, {}, 123, '', '  ']) {
    telegramWindow(initData)
    const session = setup()
    await session.loginTelegram()
    assert.equal(session.current().status, 'missingLaunch')
  }
  globalThis.window = {
    location: { protocol: 'https:', origin: 'https://app.tokenpeak.online' },
    addEventListener() {}, removeEventListener() {},
    localStorage: localStore,
    Telegram: { WebApp: { platform: 'synthetic', isVersionAtLeast: () => true,
      get initData() { throw new Error(launch) } } },
  }
  const session = setup()
  await session.loginTelegram()
  assert.equal(session.current().status, 'error')
  assert.equal(calls.length, 0)
})

test('login failures map documented business codes without echoing responses', async () => {
  telegramWindow()
  for (const [code, expected] of [
    [40101, 'unavailable'], [40102, 'launchRejected'], [40104, 'unavailable'], [40110, 'disabled'],
    [40103, 'unauthorized'], [42901, 'rateLimited'], [99, 'error'],
  ]) {
    calls = []
    sendTelegram = () => reply(sampleLogin, code)
    const session = setup()
    await session.loginTelegram()
    assert.equal(session.current().status, expected)
    assert.equal(calls.length, 1)
    assert.ok(!JSON.stringify(session.states).includes(credential))
  }
})

test('login requires a safe token, an explicit future expiry and a profile', async () => {
  telegramWindow()
  for (const [fields, expected = 'incomplete'] of [
    ...[null, undefined, '', 'one two', 'x\r\ny'].map((token) => [{ token }]),
    ...[null, undefined, 'ambiguous', 1.1].map((expiresAt) => [{ expiresAt }]),
    [{ expiresAt: nowSec }, 'expired'], [{ expiresAt: nowSec - 1 }, 'expired'],
    [{ memberId: undefined }], [{ memberId: ' ' }], [{ memberId: 3.14 }],
    [{ nickname: undefined }], [{ nickname: 5 }], [{ nickname: {} }], [{ nickname: credential }],
  ]) {
    calls = []
    sendTelegram = () => reply({ ...sampleLogin, ...fields })
    const session = setup()
    await session.loginTelegram()
    assert.equal(session.current().status, expected)
    assert.equal(calls.length, 1)
  }
})

test('email code and login use their own endpoints and body shapes', async () => {
  const session = setup()
  assert.deepEqual(await session.sendEmailCode('A@Example.INVALID'), { status: 'ok' })
  checkRequest(calls[0], '/api/auth/email/code')
  assert.equal(await calls[0].text(), JSON.stringify({ email: 'A@Example.INVALID' }))
  assert.equal(await calls[0].headers.keys().next().value, 'content-type')
  const login = await session.loginEmail('a@example.invalid', '123456')
  const { method, account, needsWallet } = session.current()
  assert.deepEqual({ method, account, needsWallet }, { method: 'email', account: 'a@example.invalid', needsWallet: true })
  assert.equal(login.status, 'ready')
  checkRequest(calls[1], '/api/auth/email/verify')
  assert.equal(await calls[1].text(), JSON.stringify({ email: 'a@example.invalid', code: '123456' }))
  assert.deepEqual([session.current().status, session.current().needsWallet], ['ready', true])
})

test('email failures distinguish invalid codes, bad email and rate limits', async () => {
  const session = setup()
  sendEmailLogin = () => reply(null, 40130)
  assert.equal((await session.loginEmail('a@example.invalid', '000000')).status, 'invalidCode')
  assert.equal(session.current().status, 'invalidCode')
  sendEmailLogin = () => reply(null, 40132)
  assert.equal((await session.loginEmail('bad', '000000')).status, 'badEmail')
  sendEmailCode = () => reply(null, 42901)
  assert.deepEqual(await session.sendEmailCode('a@example.invalid'), { status: 'rateLimited' })
  sendEmailCode = () => reply(null, 40131)
  assert.deepEqual(await session.sendEmailCode('a@example.invalid'), { status: 'unavailable' })
  // Bean validation answers a malformed address with HTTP 400 before any business code applies.
  sendEmailCode = () => Response.json({ code: 400, message: 'synthetic response', data: { email: 'x' } }, { status: 400 })
  assert.deepEqual(await session.sendEmailCode('bad'), { status: 'badEmail' })
  sendEmailCode = () => Response.json({ code: 500, message: 'synthetic response', data: null }, { status: 500 })
  assert.deepEqual(await session.sendEmailCode('a@example.invalid'), { status: 'error' })
  sendEmailLogin = () => reply(null, 40110)
  assert.equal((await session.loginEmail('a@example.invalid', '000000')).status, 'disabled')
  // Only the code endpoint has a field that a user can correct.
  sendEmailLogin = () => Response.json({ code: 400, message: 'synthetic response', data: null }, { status: 400 })
  assert.equal((await session.loginEmail('a@example.invalid', '000000')).status, 'error')
})

test('TON login requests a configured challenge and posts the binding with the network', async () => {
  const session = setup()
  const challenge = await session.requestTonChallenge()
  assert.deepEqual(challenge, {
    status: 'ok', challenge: { payload: 'synthetic-nonce', issuedAt: now, expiresAt: now + 900_000 },
  })
  checkRequest(calls[0], '/api/auth/ton/challenge')
  assert.equal(await calls[0].text(), JSON.stringify({ network: 'testnet' }))
  const result = await session.loginTon(binding)
  assert.equal(result.status, 'ready')
  checkRequest(calls[1], '/api/auth/ton/verify')
  assert.equal(await calls[1].text(), JSON.stringify({ ...binding, network: 'testnet' }))
})

test('TON challenge rejects missing configuration, bad payloads and expired challenges', async () => {
  const session = setup({ ...contract, payloadField: null })
  assert.deepEqual(await session.requestTonChallenge(), { status: 'error' })
  const bad = setup({ ...contract, domain: null })
  assert.deepEqual(await bad.requestTonChallenge(), { status: 'error' })
  sendTonChallenge = () => reply({ payload: 'bad payload', expiresAt: nowSec + 900 })
  assert.equal((await setup().requestTonChallenge()).status, 'incomplete')
  sendTonChallenge = () => reply({ payload: 'synthetic-nonce', expiresAt: nowSec - 1 })
  assert.equal((await setup().requestTonChallenge()).status, 'expired')
  // Before a wallet is connected 40108 means that the server runs on another network.
  sendTonChallenge = () => reply({ payload: 'synthetic-nonce', expiresAt: nowSec + 900 }, 40108)
  assert.equal((await setup().requestTonChallenge()).status, 'unavailable')
})

test('TON login failures map each documented code', async () => {
  for (const [code, expected] of [
    [40104, 'unavailable'], [40105, 'invalidProof'], [40106, 'badAddress'], [40107, 'domainRejected'],
    [40108, 'challengeInvalid'], [40110, 'disabled'], [42901, 'rateLimited'], [99, 'error'],
  ]) {
    sendTonLogin = () => reply(sampleLogin, code)
    const session = setup()
    assert.equal((await session.loginTon(binding)).status, expected)
    assert.equal(localStore.getItem('peak.member'), null)
  }
})

test('a TON member without a nickname logs in, survives a reload and passes /api/me', async () => {
  sendTonLogin = () => reply({ ...sampleLogin, nickname: null })
  const first = setup()
  // The profile names the wallet, also after a reload; its address is never saved.
  const ready = { status: 'ready', nickname: '', method: 'ton', account: 'Gram Wallet', expiresAt: now + 90_000 }
  assert.equal((await first.loginTon(binding, 'Gram Wallet')).status, 'ready')
  assert.ok(!localStore.getItem('peak.member').includes(binding.address))
  assert.deepEqual(first.current(), ready)
  first.unmount()

  sendMe = () => reply({ memberId: 100000, nickname: null, avatar: null, token: null, expiresAt: 0 })
  const second = setup()
  assert.deepEqual(second.current(), ready)
  await settle()
  checkRequest(calls.at(-1), '/api/me', 'GET')
  assert.deepEqual(second.current(), ready)
  assert.equal(JSON.parse(localStore.getItem('peak.member')).nickname, '')
  assert.equal(await second.logout(), 'ok')
  assert.equal(localStore.getItem('peak.member'), null)
})

test('logout uses the Bearer token and clears local state on success or unauthorized', async () => {
  telegramWindow()
  const session = setup()
  assert.equal(await session.logout(), 'unauthorized')
  await session.loginTelegram()
  sendLogout = () => reply(null)
  assert.equal(await session.logout(), 'ok')
  assert.equal(calls.at(-1).headers.get('Authorization'), 'Bearer ' + credential)
  assert.equal(session.current().status, 'signedOut')
  assert.equal(localStore.getItem('peak.member'), null)
  await session.loginTelegram()
  sendLogout = () => new Response(null, { status: 401 })
  assert.equal(await session.logout(), 'unauthorized')
  assert.equal(session.current().status, 'signedOut')
  assert.equal(localStore.getItem('peak.member'), null)
  await session.loginTelegram()
  sendLogout = () => reply(null, 99)
  assert.equal(await session.logout(), 'error')
  assert.equal(session.current().status, 'ready')
  assert.ok(localStore.getItem('peak.member'))
})

test('duplicate logins send once and reset cancels the in-flight request', async () => {
  telegramWindow()
  const first = Promise.withResolvers()
  sendTelegram = () => first.promise
  const session = setup()
  const pending = session.loginTelegram()
  assert.equal(await session.loginTelegram(), null)
  assert.equal(calls.length, 1)
  session.reset()
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(session.current().status, 'signedOut')
  assert.equal(localStore.getItem('peak.member'), null)
  first.resolve(reply(sampleLogin))
  await pending
  assert.equal(session.current().status, 'signedOut')
  sendTelegram = () => reply(sampleLogin)
  assert.equal((await session.loginTelegram()).status, 'ready')
})

test('expired sessions clear the token and cannot reach ready without a new login', async (t) => {
  telegramWindow()
  const session = setup()
  await session.loginTelegram()
  assert.equal(session.current().status, 'ready')
  t.mock.timers.tick(90_000)
  assert.deepEqual(session.current(), { status: 'expired' })
  assert.equal(localStore.getItem('peak.member'), null)
  assert.equal(await session.logout(), 'unauthorized')
})

test('a saved session restores after reload and is validated through /api/me', async () => {
  telegramWindow()
  const first = setup()
  await first.loginTelegram()
  assert.ok(localStore.getItem('peak.member'))
  first.unmount()
  sendMe = () => reply({ memberId: 100000, nickname: '刷新后昵称', avatar: null, token: null, expiresAt: 0 })
  const second = setup()
  assert.deepEqual(second.current(), {
    status: 'ready', nickname: sampleLogin.nickname, method: 'telegram', account: '', expiresAt: now + 90_000,
  })
  await settle()
  assert.deepEqual(second.current(), {
    status: 'ready', nickname: '刷新后昵称', method: 'telegram', account: '', expiresAt: now + 90_000,
  })
  assert.equal(calls.length, 2)
  checkRequest(calls[1], '/api/me', 'GET')
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer ' + credential)
  assert.match(localStore.getItem('peak.member'), /刷新后昵称/)
})

test('expired, malformed and other-origin saved sessions are ignored', () => {
  const saved = { origin, token: credential, nickname: '旧昵称', method: 'telegram', account: '', expiresAt: now + 99_000 }
  for (const change of [
    { expiresAt: now - 1 }, { origin: 'https://api.invalid' }, { account: undefined },
    // Sessions saved before the login method was recorded ask for one new login.
    { method: undefined }, { method: 'other' },
  ]) {
    localStore.setItem('peak.member', JSON.stringify({ ...saved, ...change }))
    assert.equal(setup().current().status, 'signedOut', JSON.stringify(change))
  }
  localStore.setItem('peak.member', 'not json')
  assert.equal(setup().current().status, 'signedOut')
  assert.equal(calls.length, 0)
})

test('a session invalidated on the server is cleared when restored', async () => {
  telegramWindow()
  const first = setup()
  await first.loginTelegram()
  first.unmount()
  sendMe = () => reply(null, 40103)
  const second = setup()
  await settle()
  assert.equal(second.current().status, 'unauthorized')
  assert.equal(localStore.getItem('peak.member'), null)
})

test('dispose cancels in-flight requests and suppresses late failures', async () => {
  telegramWindow()
  const first = Promise.withResolvers()
  sendTelegram = () => first.promise
  const session = setup()
  const pending = session.loginTelegram()
  session.dispose()
  first.reject(new Error('synthetic failure'))
  await pending
  assert.equal(calls[0].signal.aborted, true)
  assert.ok(!session.states.some(({ status }) => status === 'ready'))
})

test('ping is isolated, anonymous and grades the connection by a valid answer and its time', async (t) => {
  const session = setup()
  assert.equal(await ping(null, new AbortController().signal), 'unknown')
  assert.equal(await ping({ ...contract, origin: 'http://api.tokenpeak.online' }, new AbortController().signal), 'unknown')
  assert.equal(calls.length, 0)
  const { signal } = new AbortController()
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  for (const [elapsed, connection] of [[0, 'stable'], [800, 'stable'], [801, 'unstable'], [3000, 'unstable'], [3001, 'poor']]) {
    sendPing = () => {
      clock += elapsed
      return reply('ok')
    }
    assert.equal(await ping(contract, signal), connection, `${elapsed} ms`)
    checkRequest(calls.at(-1), '/api/ping', 'GET')
  }
  sendPing = () => reply(null, 99)
  assert.equal(await ping(contract, signal), 'poor')
  sendPing = () => { throw new TypeError('synthetic offline') }
  assert.equal(await ping(contract, signal), 'poor')
  for (const data of [null, 'other', { status: 'ok' }]) {
    sendPing = () => reply(data)
    assert.equal(await ping(contract, signal), 'poor', JSON.stringify(data))
  }
  assert.equal(session.states.length, 1)
})
