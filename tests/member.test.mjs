import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { apiConfig as memberContract } from '../src/api/apiConfig.ts'
import { ping } from '../src/api/memberApi.ts'
import { initialMemberState, makeMemberSession } from '../src/memberSession.ts'

const origin = 'https://api.tokenpeak.online'
const launch = 'synthetic%2Bdata=one+two&x=%26'
const credential = 'synthetic-login-value'
const now = 1_750_000_000_000
const sampleLogin = {
  memberId: 'synthetic-id', nickname: '旧昵称', avatar: null, token: credential, expiresAt: now + 90_000,
}
const sampleMe = {
  ...sampleLogin, nickname: '新昵称', avatar: 'https://example.invalid/icon', token: null, expiresAt: 0,
}

function reply(data, code = 0) {
  return Response.json({ code, message: 'synthetic response', data })
}

const originalFetch = globalThis.fetch
let calls
let sendLogin
let sendMe
let launchReads
let app

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  calls = []
  launchReads = 0
  app = { platform: 'synthetic', get initData() { launchReads++; return launch } }
  globalThis.window = { Telegram: { WebApp: app }, location: { protocol: 'https:', origin: 'https://app.tokenpeak.online' } }
  sendLogin = () => reply(sampleLogin)
  sendMe = () => reply(sampleMe)
  globalThis.fetch = async (request) => {
    calls.push(request)
    return request.url === origin + '/api/me' ? sendMe(request) : sendLogin(request)
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  delete globalThis.window
})

// Only the fixture defines the expiry unit.
const contract = {
  origin, appOrigin: 'https://app.tokenpeak.online', network: 'testnet', chain: '-3',
  profileFields: ['memberId', 'nickname'],
  expiryMs: (value) => typeof value === 'number' ? value : null,
}

function setup(rules = contract) {
  const states = [initialMemberState(rules)]
  const session = makeMemberSession(rules, (state) => states.push(state))
  return { ...session, states, current: () => states.at(-1) }
}

function checkRequest(request, path, method = 'GET') {
  assert.ok(request.url === origin + path)
  assert.equal(request.method, method)
  assert.equal(request.redirect, 'error')
  assert.equal(request.cache, 'no-store')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.referrerPolicy, 'no-referrer')
  if (method === 'GET') {
    assert.equal(request.body, null)
    if (path === '/api/me') {
      assert.deepEqual([...request.headers.keys()], ['authorization'])
      assert.ok(request.headers.get('Authorization') === 'Bearer ' + credential)
    } else {
      assert.equal([...request.headers].length, 0)
    }
  }
}

test('only an explicit login reads the unmodified launch string and requests the matching profile', async () => {
  const session = setup()
  assert.equal(session.current().status, 'signedOut')
  assert.equal(launchReads, 0)
  assert.equal(calls.length, 0)
  await session.login()
  assert.equal(launchReads, 1)
  assert.equal(calls.length, 2)
  checkRequest(calls[0], '/api/auth/telegram', 'POST')
  assert.deepEqual([...calls[0].headers.keys()], ['content-type'])
  assert.equal(calls[0].headers.get('content-type'), 'application/json')
  assert.ok(await calls[0].text() === JSON.stringify({ initData: launch }))
  checkRequest(calls[1], '/api/me')
  assert.deepEqual(session.states.map(({ status }) => status), ['signedOut', 'loading', 'ready'])
  assert.ok(JSON.stringify(session.current()) === JSON.stringify({
    status: 'ready', nickname: sampleMe.nickname, expiresAt: sampleLogin.expiresAt,
  }))
  await session.login()
  assert.equal(calls.length, 2)
})

test('non-Telegram and unknown platforms never read launch data or make requests', async () => {
  for (const platform of [undefined, null, '', ' ', 'unknown', 1]) {
    app.platform = platform
    const session = setup()
    await session.login()
    assert.equal(session.current().status, 'outside')
  }
  delete globalThis.window.Telegram
  const session = setup()
  await session.login()
  assert.equal(session.current().status, 'outside')
  assert.equal(launchReads, 0)
  assert.equal(calls.length, 0)
})

test('no credentials leave an insecure page or an unconfirmed contract', async () => {
  for (const rules of [
    memberContract, {}, { ...contract, expiryMs: undefined },
    ...['http://api.tokenpeak.online', origin + '.invalid', origin + '/other', origin + '@example.invalid']
      .map((origin) => ({ ...contract, origin })),
  ]) {
    const session = setup(rules)
    await session.login()
    assert.equal(session.current().status, 'unconfirmed')
  }
  globalThis.window.location.protocol = 'http:'
  await setup().login()
  assert.equal(launchReads, 0)
  assert.equal(calls.length, 0)
})

test('missing or unreadable launch data cannot authenticate', async () => {
  for (const initData of [null, undefined, {}, 123, '', '  ']) {
    globalThis.window.Telegram.WebApp = { platform: 'synthetic', initData }
    const session = setup()
    await session.login()
    assert.equal(session.current().status, 'missingLaunch')
  }
  globalThis.window.Telegram.WebApp = { platform: 'synthetic', get initData() { throw new Error(launch) } }
  const session = setup()
  await session.login()
  assert.equal(session.current().status, 'error')
  assert.equal(calls.length, 0)
})

for (const stage of ['login', 'me']) {
  test(stage + ' rejects HTTP, business, JSON, transport and envelope errors without echoing them', async () => {
    for (const [respond, expected = 'error'] of [
      [() => new Response(credential, { status: 401 }), 'unauthorized'],
      [() => Response.json({ code: 40103, message: '', data: null }, { status: 401 }), 'unauthorized'],
      [() => Response.json({ code: 0, message: '', data: sampleMe }, { status: 401 }), 'unauthorized'],
      [() => reply(null, 40103), 'unauthorized'],
      [() => new Response(launch, { status: 500 })],
      [() => new Response(null, { status: 204 })],
      [() => Response.json({ code: 0, message: '', data: sampleMe }, { status: 201 })],
      [() => reply(null, 99)],
      [() => reply(sampleMe, 99)],
      [() => reply(sampleMe, '0')],
      [() => Response.json({ data: sampleMe, message: '' })],
      [() => Response.json({ data: sampleMe, code: 0, message: {} })],
      [() => new Response('invalid JSON')],
      [() => { throw new Error(credential + launch) }],
    ]) {
      if (stage === 'login') sendLogin = respond
      else sendMe = respond
      calls = []
      const session = setup()
      await session.login()
      assert.equal(session.current().status, expected)
      assert.equal(calls.length, stage === 'login' ? 1 : 2)
      const visible = JSON.stringify(session.states)
      assert.ok(!visible.includes(launch) && !visible.includes(credential))
    }
  })

  test(stage + ' rejects missing and generic data', async () => {
    for (const data of [null, undefined, 'string', [], {}]) {
      if (stage === 'login') sendLogin = () => reply(data)
      else sendMe = () => reply(data)
      calls = []
      const session = setup()
      await session.login()
      assert.equal(session.current().status, 'incomplete')
      assert.equal(calls.length, stage === 'login' ? 1 : 2)
    }
  })
}

test('documented login business failures stop before me, even with plausible data', async () => {
  for (const [code, expected] of [[40101, 'unavailable'], [40102, 'launchRejected'], [40104, 'unavailable']]) {
    for (const data of [null, sampleLogin]) {
      calls = []
      sendLogin = () => reply(data, code)
      const session = setup()
      await session.login()
      assert.equal(session.current().status, expected)
      assert.equal(calls.length, 1)
    }
  }
})

test('login requires a safe token and a known, future deadline before contacting me', async () => {
  for (const [fields, expected = 'incomplete'] of [
    ...[null, undefined, 42, '', '  ', 'one two', 'x\r\ny', launch].map((token) => [{ token }]),
    ...[null, undefined, 'ambiguous', 1.1].map((expiresAt) => [{ expiresAt }]),
    [{ expiresAt: now }, 'expired'], [{ expiresAt: now - 1 }, 'expired'],
  ]) {
    calls = []
    sendLogin = () => reply({ ...sampleLogin, ...fields })
    const session = setup()
    await session.login()
    assert.equal(session.current().status, expected)
    assert.equal(calls.length, 1)
  }
})

test('login needs no profile fallback and me never replaces the login expiry', async () => {
  sendLogin = () => reply({ token: credential, expiresAt: sampleLogin.expiresAt })
  const session = setup()
  await session.login()
  assert.equal(session.current().status, 'ready')
  assert.equal(session.current().expiresAt, sampleLogin.expiresAt)
  assert.ok(session.current().nickname === sampleMe.nickname)
})

test('mismatched profiles, invalid nicknames and credential echoes stay out of UI state', async () => {
  for (const fields of [
    { memberId: 'other' }, { nickname: {} }, { nickname: launch }, { nickname: credential },
    { memberId: null }, { memberId: ' ' }, { memberId: undefined }, { memberId: 3.14 },
    { nickname: null }, { nickname: '  ' }, { nickname: undefined },
    { token: 'other-secret' }, { token: undefined }, { expiresAt: undefined }, { expiresAt: '0' },
    { expiresAt: now + 60_000 },
  ]) {
    sendMe = () => reply({ ...sampleMe, ...fields })
    const session = setup()
    await session.login()
    assert.equal(session.current().status, 'incomplete')
  }
})

test('ping is isolated, anonymous and requires a successful string response', async () => {
  const { signal } = new AbortController()
  const session = setup()
  assert.equal(await ping(null, signal), 'unconfirmed')
  assert.equal(await ping({ ...contract, origin: 'http://api.tokenpeak.online' }, signal), 'unconfirmed')
  assert.equal(calls.length, 0)
  for (const [respond, expected = 'error'] of [
    [() => reply('ok'), 'responded'], [() => reply('pong')], [() => reply('OK')], [() => reply({})], [() => reply(null, 12)],
    [() => reply('ok', 42)], [() => reply('  ')], [() => new Response(null, { status: 401 })],
    [() => { throw new Error('offline') }],
  ]) {
    sendLogin = respond
    assert.equal(await ping(contract, signal), expected)
    checkRequest(calls.at(-1), '/api/ping')
  }
  assert.equal(launchReads, 0)
  assert.equal(session.states.length, 1)
  const total = calls.length
  assert.equal(await ping(contract, AbortSignal.abort()), 'error')
  assert.equal(calls.length, total)
})

test('duplicate clicks send once, reset cancels login and a late response cannot start me', async () => {
  const first = Promise.withResolvers()
  sendLogin = () => first.promise
  const session = setup()
  const pending = session.login()
  await session.login()
  assert.equal(calls.length, 1)
  assert.equal(launchReads, 1)
  session.reset()
  assert.equal(calls[0].signal.aborted, true)
  sendLogin = () => reply(sampleLogin)
  await session.login()
  assert.equal(session.current().status, 'ready')
  first.resolve(reply(sampleLogin))
  await pending
  assert.equal(calls.length, 3)
  assert.equal(session.current().status, 'ready')
})

test('timeout clears busy state, allows manual retry and ignores late me even if abort is ignored', async (t) => {
  const started = Promise.withResolvers()
  const first = Promise.withResolvers()
  sendMe = () => { started.resolve(); return first.promise }
  const session = setup()
  const pending = session.login()
  await started.promise
  await session.login()
  assert.equal(calls.length, 2)
  t.mock.timers.tick(15_000)
  assert.equal(calls[1].signal.aborted, true)
  assert.equal(session.current().status, 'timeout')
  assert.equal(calls.length, 2)
  sendMe = () => reply(sampleMe)
  await session.login()
  first.resolve(reply({ ...sampleMe, nickname: '过期资料' }))
  await pending
  assert.ok(session.current().nickname === sampleMe.nickname)
  assert.equal(calls.length, 4)
})

test('session expires at the login deadline or when a suspended page resumes', async (t) => {
  const session = setup()
  await session.login()
  t.mock.timers.tick(89_999)
  assert.equal(session.current().status, 'ready')
  t.mock.timers.tick(1)
  assert.deepEqual(session.current(), { status: 'expired' })
  sendLogin = () => reply({ ...sampleLogin, expiresAt: now + 150_000 })
  await session.login()
  assert.equal(session.current().expiresAt, now + 150_000)
  t.mock.timers.setTime(now + 151_000)
  session.checkExpiry()
  assert.deepEqual(session.current(), { status: 'expired' })
  assert.equal(calls.length, 4)
})

test('expiry during me prevents a ready transition', async (t) => {
  sendLogin = () => reply({ ...sampleLogin, expiresAt: now + 100 })
  sendMe = () => {
    t.mock.timers.tick(150)
    return reply(sampleMe)
  }
  const session = setup()
  await session.login()
  assert.equal(session.current().status, 'expired')
  assert.ok(!session.states.some(({ status }) => status === 'ready'))
})

test('dispose cancels in-flight requests and suppresses late failures', async () => {
  const first = Promise.withResolvers()
  sendLogin = () => first.promise
  const session = setup()
  const pending = session.login()
  session.dispose()
  first.reject(new Error('synthetic failure'))
  await pending
  assert.equal(calls[0].signal.aborted, true)
  assert.deepEqual(session.states.map(({ status }) => status), ['signedOut', 'loading'])
})
