import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { parseApiConfig } from '../src/api/apiConfig.ts'
import { makeMemberSession } from '../src/memberSession.ts'
import { getBinding } from '../src/tonProof.ts'

const now = 1_750_000_000_000
const app = 'https://app.tokenpeak.online'
const origin = 'https://api.tokenpeak.online'
const domain = new URL(app).hostname
const payment = '0:' + 'ab'.repeat(32)
const receiving = '0:' + 'cd'.repeat(32)
const publicKey = 'ef'.repeat(32)
const proof = {
  timestamp: now / 1000, domain: { value: domain, lengthBytes: domain.length },
  payload: 'synthetic-challenge', signature: btoa('x'.repeat(64)),
}

const binding = { address: receiving, publicKey, proof }

// The response keys and time unit below apply only to this synthetic fixture.
const env = {
  VITE_PEAK_ENV: 'test', VITE_APP_URL: app, VITE_TON_NETWORK: 'testnet', VITE_API_ORIGIN: origin,
  VITE_PEAK_EXPIRY_FORMAT: 'unix-milliseconds', VITE_PEAK_PROFILE_FIELDS: 'subject,display',
  VITE_PEAK_WALLET_FIELDS: 'first,second', VITE_PEAK_PAYLOAD_FIELD: 'nonce',
  VITE_TON_PROOF_DOMAIN: domain, VITE_TON_PUBLIC_CHALLENGE: 'true',
}

function reply(data, code = 0) {
  return Response.json({ code, message: 'synthetic', data })
}

const originalFetch = globalThis.fetch
let calls
let respond
let member
const signal = new AbortController().signal

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  globalThis.window = { location: new URL(app), Telegram: { WebApp: { platform: 'test', initData: 'synthetic-launch' } } }
  calls = []
  member = 1
  respond = () => reply(null)
  globalThis.fetch = async (request) => {
    if (request.url === origin + '/api/auth/telegram') {
      return reply({ subject: member, token: 'synthetic-' + member, expiresAt: now + 1_800_000 })
    }
    if (request.url === origin + '/api/me') {
      return reply({ subject: member, display: '测试会员', token: null, expiresAt: 0 })
    }
    calls.push(request)
    return respond(request)
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  delete globalThis.window
})

async function setup(overrides = {}) {
  const config = parseApiConfig({ ...env, ...overrides }, app)
  const states = []
  const session = makeMemberSession(config, ({ status }) => states.push(status))
  assert.ok(!session.getWalletApi())
  await session.login()
  assert.equal(states.at(-1), 'ready')
  return { session, states, api: session.getWalletApi() }
}

function checkRequest(request, path, method = 'GET') {
  assert.ok(request.url === origin + '/api/ton/' + path)
  assert.equal(request.method, method)
  assert.ok(request.headers.get('Authorization') === 'Bearer synthetic-' + member)
  assert.equal(request.redirect, 'error')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.cache, 'no-store')
  assert.equal(request.referrerPolicy, 'no-referrer')
  if (method === 'GET') {
    assert.deepEqual([...request.headers.keys()], ['authorization'])
    assert.ok(request.body === null)
  } else {
    assert.deepEqual([...request.headers.keys()], ['authorization', 'content-type'])
    assert.equal(request.headers.get('content-type'), 'application/json')
  }
}

for (const role of ['payment', 'receiving']) {
  test(role + ' uses the authenticated routes and forwards only the binding proof fields', async (t) => {
    const { api } = await setup()
    respond = () => reply({ first: payment, second: null, extra: true })
    const wallets = await api.wallets(signal)
    assert.ok(isDeepStrictEqual(wallets, { payment, receiving: null }))
    respond = () => {
      t.mock.timers.tick(1000)
      return reply({ nonce: proof.payload })
    }
    const challenge = await api.challenge(signal)
    assert.ok(isDeepStrictEqual(challenge, { payload: proof.payload, issuedAt: now, expiresAt: now + 900_000 }))
    const wallet = {
      account: { address: receiving, chain: api.config.chain, publicKey, walletStateInit: 'omit' },
      connectItems: { tonProof: { name: 'ton_proof', proof: { ...proof, extra: 'omit' } } },
    }
    const result = getBinding(wallet, { chain: api.config.chain, role, domain, wallets, challenge }, Date.now())
    assert.equal(result.status, 'valid')
    respond = () => reply(null)
    assert.equal(await api.bind(role, result.binding, signal), 'ok')
    assert.equal(calls.length, 3)
    checkRequest(calls[0], 'wallets')
    checkRequest(calls[1], 'proof-payload')
    checkRequest(calls[2], role + '-wallet', 'POST')
    assert.ok(isDeepStrictEqual(await calls[2].json(), { address: receiving, publicKey, proof }))
  })
}

test('wallet query distinguishes explicitly empty addresses from missing or invalid fields', async () => {
  const { api } = await setup()
  respond = () => reply({ first: null, second: null })
  assert.ok(isDeepStrictEqual(await api.wallets(signal), { payment: null, receiving: null }))
  respond = () => reply({ first: payment, second: receiving })
  assert.ok(isDeepStrictEqual(await api.wallets(signal), { payment, receiving }))
  for (const data of [null, 'string', [], {}, { first: payment }, { second: null },
    { first: 5, second: receiving }, { first: payment, second: 'not-raw' }]) {
    respond = () => reply(data)
    assert.ok(await api.wallets(signal) === null)
  }
})

test('challenge requires a configured shape, nonempty safe value and the public payload decision', async () => {
  const { api } = await setup()
  for (const data of [null, proof.payload, [], {}, ...[undefined, 1, ' ', 'x?y', 'a'.repeat(129),
    'synthetic-1'].map((nonce) => ({ nonce }))]) {
    respond = () => reply(data)
    assert.ok(await api.challenge(signal) === null)
  }
  const direct = await setup({ VITE_PEAK_PAYLOAD_FIELD: '$' })
  respond = () => reply({ nonce: proof.payload })
  assert.ok(await direct.api.challenge(signal) === null)
  respond = () => reply(proof.payload)
  assert.ok((await direct.api.challenge(signal))?.payload === proof.payload)
  calls = []
  for (const key of ['VITE_TON_PROOF_DOMAIN', 'VITE_PEAK_WALLET_FIELDS', 'VITE_PEAK_PAYLOAD_FIELD',
    'VITE_TON_PUBLIC_CHALLENGE']) {
    const restricted = await setup({ [key]: undefined })
    assert.ok(await restricted.api.challenge(signal) === null)
    assert.equal(await restricted.api.bind('payment', binding, signal), 'error')
    if (key === 'VITE_PEAK_WALLET_FIELDS') assert.ok(await restricted.api.wallets(signal) === null)
  }
  assert.equal(calls.length, 0)
})

test('invalid roles and a changed application origin cannot send requests', async () => {
  const { api } = await setup()
  assert.equal(await api.bind('unknown', binding, signal), 'error')
  globalThis.window.location = new URL('https://different.example.invalid')
  assert.ok(await api.wallets(signal) === null)
  assert.ok(await api.challenge(signal) === null)
  assert.equal(await api.bind('payment', binding, signal), 'error')
  assert.equal(calls.length, 0)
})

test('401 wins over conflicting examples and 40103 clears the session on every protected wallet operation', async () => {
  for (const operation of ['wallets', 'challenge', 'payment', 'receiving']) {
    for (const failure of [
      () => Response.json({ code: 0, message: '', data: {} }, { status: 401 }),
      () => reply(null, 40103),
    ]) {
      const { session, api, states } = await setup()
      respond = failure
      if (operation === 'wallets' || operation === 'challenge') assert.ok(await api[operation](signal) === null)
      else assert.equal(await api.bind(operation, binding, signal), 'unauthorized')
      assert.equal(states.at(-1), 'unauthorized')
      assert.ok(api.lifetime.aborted && !session.getWalletApi())
    }
  }
  assert.equal(calls.length, 8)
})

test('GET errors return no data and an ambiguous submitted write stays unknown without retries', async () => {
  const { api } = await setup()
  for (const failure of [
    () => new Response(null, { status: 500 }), () => new Response(null, { status: 204 }),
    () => new Response('malformed JSON'), () => Response.json({ code: 0 }),
    () => reply(null, '0'), () => { throw new Error('synthetic transport failure') },
  ]) {
    calls = []
    respond = failure
    assert.ok(await api.wallets(signal) === null)
    assert.ok(await api.challenge(signal) === null)
    assert.equal(await api.bind('payment', binding, signal), 'unknown')
    assert.equal(calls.length, 3)
  }
})

test('business rejections do not authenticate a challenge or bind a wallet', async () => {
  const { api } = await setup()
  for (const [code, expected] of [[40105, 'invalidProof'], [40106, 'badAddress'], [40107, 'domainRejected'], [400, 'error']]) {
    respond = () => reply({ first: payment, second: null, nonce: proof.payload }, code)
    assert.ok(await api.wallets(signal) === null)
    assert.ok(await api.challenge(signal) === null)
    for (const role of ['payment', 'receiving']) assert.equal(await api.bind(role, binding, signal), expected)
  }
})

test('an expired session cannot read, sign or bind, even when its background timer has not run', async (t) => {
  const { session, api, states } = await setup()
  t.mock.timers.setTime(now + 1_800_000)
  assert.ok(await api.wallets(signal) === null)
  assert.ok(await api.challenge(signal) === null)
  assert.equal(await api.bind('payment', binding, signal), 'unauthorized')
  assert.ok(!session.getWalletApi() && api.lifetime.aborted)
  assert.equal(states.at(-1), 'expired')
  assert.equal(calls.length, 0)
})

test('a suspended page ignores late read success and treats an expired submitted write as unknown', async (t) => {
  const { api, states } = await setup()
  const gate = Promise.withResolvers()
  respond = async () => {
    await gate.promise
    return reply({ first: payment, second: null, nonce: proof.payload })
  }
  const wallets = api.wallets(signal)
  const challenge = api.challenge(signal)
  const bindingResult = api.bind('receiving', binding, signal)
  assert.equal(calls.length, 3)
  t.mock.timers.setTime(now + 1_800_000)
  gate.resolve()
  assert.ok(await wallets === null)
  assert.ok(await challenge === null)
  assert.equal(await bindingResult, 'unknown')
  assert.equal(states.at(-1), 'expired')
  assert.ok(api.lifetime.aborted)
  assert.equal(calls.length, 3)
})

test('reset cancels a pending request and the old API cannot use a later member’s credential', async () => {
  const { api, session, states } = await setup()
  const pending = Promise.withResolvers()
  respond = () => pending.promise
  const late = api.wallets(signal)
  session.reset()
  assert.ok(calls[0].signal.aborted)
  member++
  await session.login()
  pending.resolve(new Response(null, { status: 401 }))
  assert.ok(await late === null)
  assert.equal(states.at(-1), 'ready')
  assert.ok(await api.challenge(signal) === null)
  assert.equal(await api.bind('receiving', binding, signal), 'unauthorized')
  assert.equal(calls.length, 1)
  respond = () => reply({ first: null, second: null })
  assert.ok(await session.getWalletApi().wallets(signal))
  checkRequest(calls[1], 'wallets')
})

test('an already cancelled write never sends, a timed out write cannot claim success', async (t) => {
  const { api } = await setup()
  const cancelled = AbortSignal.abort()
  assert.equal(await api.bind('receiving', binding, cancelled), 'error')
  assert.equal(calls.length, 0)
  const controller = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => controller.signal)
  const pending = Promise.withResolvers()
  respond = () => pending.promise
  const late = api.bind('payment', binding, signal)
  controller.abort(new DOMException('Timed out', 'TimeoutError'))
  assert.ok(calls[0].signal.aborted)
  pending.resolve(reply(null))
  assert.equal(await late, 'unknown')
  assert.equal(calls.length, 1)
})
