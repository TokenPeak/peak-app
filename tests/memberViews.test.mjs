import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { TonConnectUIContext } from '@tonconnect/ui-react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './helpers/tsx-loader.mjs'

const buttons = []
globalThis.document = { documentElement: { dataset: {} } }
const unloadComponents = loadComponents()
globalThis.peakVersionLabel = 'offline'
globalThis.testElement = (tag, props, ...children) => {
  const element = createElement(tag, props, ...children)
  if (tag === 'button') buttons.push(element.props)
  return element
}
after(() => {
  unloadComponents()
  delete globalThis.document
  delete globalThis.peakVersionLabel
})

const { NavContext } = await import('../src/nav.tsx')
const { NavProvider } = await import('../src/NavProvider.tsx')
const { MemberShell } = await import('../src/App.tsx')
const { LoginScreen } = await import('../src/screens/LoginScreen.tsx')
const { MemberLoginScreen } = await import('../src/screens/MemberLoginScreen.tsx')
const { MemberAuthScreen } = await import('../src/screens/MemberAuthScreen.tsx')
const { MeScreen } = await import('../src/screens/MeScreen.tsx')
const { makeMemberSession } = await import('../src/memberSession.ts')

const origin = 'https://app.tokenpeak.online'
const config = {
  appOrigin: origin, origin: 'https://api.tokenpeak.online', network: 'testnet', chain: '-3',
  domain: 'app.tokenpeak.online', payloadField: 'payload',
  profileFields: ['memberId', 'nickname'], expiryMs: (value) => typeof value === 'number' ? value * 1000 : null,
}
const events = []
const navigation = {
  screen: { kind: 'tab', tab: 'me' }, tab: (tab) => events.push(tab), push: ({ kind }) => events.push(kind),
  back: () => events.push('back'),
}

function render(component, props, wrap) {
  buttons.length = 0
  events.length = 0
  const tree = createElement(component, props)
  const html = renderToStaticMarkup(wrap ? wrap(tree) : tree)
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
  assert.ok(!html.includes('https://'))
  assert.equal(events.length, 0)
  return html
}

function buttonText(value) {
  if (Array.isArray(value)) return value.map(buttonText).join('')
  if (typeof value === 'string') return value
  return value?.props?.children ? buttonText(value.props.children) : ''
}

function click(label) {
  const button = buttons.find(({ children, 'aria-label': name }) => (name ?? buttonText(children)) === label)
  assert.ok(button && !button.disabled && button.type === 'button', label)
  return button.onClick()
}

const noopSession = {
  loginTelegram: async () => null, sendEmailCode: async () => ({ status: 'error' }),
  loginEmail: async () => null, requestTonChallenge: async () => ({ status: 'error' }),
  loginTon: async () => null, logout: async () => 'error',
  getState: () => ({ status: 'signedOut' }),
  reset() {}, checkExpiry() {}, dispose() {}, mount: () => () => {},
}

test('without member data the welcome page enters the sample app without a Telegram launch', () => {
  const html = render(LoginScreen, { onStart: () => events.push('start') })
  assert.equal(buttons.length, 1)
  assert.equal(buttons[0]['aria-describedby'], 'login-terms')
  assert.equal(buttons[0]['aria-label'], undefined)
  assert.match(html, /<p [^>]*id="login-terms"[^>]*>继续即表示你同意《<span>服务条款<\/span>》和《<span>隐私政策<\/span>》<\/p>/)
  assert.doesNotMatch(html, /<a\b|role="link"|tabindex=/i)
  assert.ok(html.includes('logo-word.svg'))
  assert.ok(!html.includes('钱包'))
  assert.ok(!html.includes('请在 Telegram'))
  assert.equal(buttons[0].disabled, undefined)
  click('立即开始')
  assert.deepEqual(events, ['start'])
})

test('a configured member service offers Email, Telegram and TON login entries, not wallet binding', () => {
  for (const hash of ['', '#/market', '#/me', '#/connect']) {
    globalThis.window = { location: new URL(origin + '/' + hash) }
    try {
      const html = render(MemberShell, { config }, (tree) => createElement(NavProvider, null, tree))
      assert.ok(html.includes('欢迎来到 Peak'))
      assert.ok(html.includes('立即开始'))
      for (const label of ['电子邮箱', 'Telegram', 'TON Connect']) {
        const button = buttons.find(({ children }) => buttonText(children) === label)
        assert.ok(button && !button.disabled, label)
      }
      assert.ok(!html.includes('获取验证码'))
      assert.ok(!html.includes('——使用你喜欢的登录方式'))
      assert.ok(!html.includes('绑定钱包') && !html.includes('收款钱包') && !html.includes('付款钱包'))
    } finally {
      delete globalThis.window
    }
  }
})

test('the welcome login order follows Telegram and wallet browsers', () => {
  const props = { status: 'signedOut', session: noopSession, config, onStart() {}, onAuthenticated() {} }
  try {
    globalThis.window = {
      location: new URL(origin),
      Telegram: { WebApp: { platform: 'ios', isVersionAtLeast: () => true, initData: '' } },
    }
    const telegramFirst = render(MemberLoginScreen, props)
    assert.ok(telegramFirst.indexOf('>Telegram<') < telegramFirst.indexOf('>TON Connect<'))
    globalThis.window = {
      location: new URL(origin),
      TonConnectWallet: { tonconnect: { isWalletBrowser: true } },
    }
    const tonFirst = render(MemberLoginScreen, props)
    assert.ok(tonFirst.indexOf('>TON Connect<') < tonFirst.indexOf('>Telegram<'))
  } finally {
    delete globalThis.window
  }
})

test('a guest on a member page can enter the market from the welcome page', () => {
  globalThis.window = { location: new URL(origin + '/#/me') }
  try {
    render(MemberShell, { config }, (tree) => createElement(NavContext.Provider, { value: navigation }, tree))
    click('立即开始')
    assert.deepEqual(events, ['market'])
  } finally {
    delete globalThis.window
  }
})

test('Telegram login in a member build waits for the button and sends the launch data', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (request) => {
    requests.push(request)
    return Response.json({ code: 40102, message: 'synthetic response', data: null })
  })
  globalThis.window = {
    location: new URL(origin),
    Telegram: {
      WebApp: {
        platform: 'synthetic', isVersionAtLeast: () => true,
        initData: 'synthetic%2Bdata=one',
      },
    },
  }
  t.after(() => { delete globalThis.window })
  render(MemberShell, { config }, (tree) => createElement(NavProvider, null, tree))
  assert.equal(requests.length, 0)
  const session = makeMemberSession(config)
  t.after(() => session.dispose())
  render(MemberAuthScreen, {
    status: 'signedOut', session, config, method: 'telegram',
    onMethodChange() {}, onBack() {}, onAuthenticated() {},
  })
  click('使用 Telegram 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://api.tokenpeak.online/api/auth/telegram')
  assert.equal(await requests[0].text(), JSON.stringify({ initData: 'synthetic%2Bdata=one' }))
})

test('a successful login calls the authenticated callback', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 0,
    message: 'synthetic response',
    data: {
      memberId: 100000, nickname: 'synthetic', avatar: null,
      token: 'synthetic-login-value', expiresAt: Math.floor(Date.now() / 1000) + 90,
    },
  }))
  globalThis.window = {
    location: new URL(origin + '/#/me'),
    Telegram: {
      WebApp: {
        platform: 'synthetic', isVersionAtLeast: () => true,
        initData: 'synthetic%2Bdata=one',
      },
    },
  }
  t.after(() => { delete globalThis.window })
  const session = makeMemberSession(config)
  t.after(() => session.dispose())
  render(MemberAuthScreen, {
    status: 'signedOut', session, config, method: 'telegram',
    onMethodChange() {}, onBack() {}, onAuthenticated: () => events.push('market'),
  })
  click('使用 Telegram 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(events, ['market'])
})

test('member login statuses are explained without exposing server responses', () => {
  const notices = {
    outside: '请在 Telegram 小程序内使用 Telegram 登录',
    missingLaunch: '登录信息无效或已过期，请重新打开小程序',
    launchRejected: '登录信息无效或已过期，请重新打开小程序',
    expired: '登录已失效，请重新登录',
    unauthorized: '登录已失效，请重新登录',
    incomplete: '无法确认登录结果，请重试',
    unavailable: '登录服务暂不可用，请稍后重试',
    invalidCode: '验证码错误或已失效，请重新获取',
    badEmail: '邮箱格式不正确',
    rateLimited: '操作过于频繁，请稍后再试',
    invalidProof: '钱包验证未通过，请重新连接钱包',
    challengeInvalid: '钱包验证未通过，请重新连接钱包',
    error: '登录失败，请重试',
  }
  for (const [status, notice] of Object.entries(notices)) {
    const html = render(MemberLoginScreen, { status, session: noopSession, config, onStart() {}, onAuthenticated() {} })
    assert.ok(html.includes(notice), status)
    assert.ok(!html.includes('synthetic response'))
  }
  const loading = render(MemberLoginScreen, { status: 'loading', session: noopSession, config, onStart() {}, onAuthenticated() {} })
  assert.ok(loading.includes('正在登录…'))
})

test('TON login starts a challenge, prepares the proof and opens the wallet modal', async () => {
  const calls = []
  const ui = {
    connector: { wallet: null }, account: null,
    onStatusChange: () => () => {},
    onModalStateChange: () => () => {},
    setConnectRequestParameters: (value) => calls.push(['parameters', value]),
    openModal: async () => calls.push(['modal']),
    closeModal: async () => {},
    disconnect: async () => {},
  }
  const session = {
    ...noopSession,
    requestTonChallenge: async () => {
      calls.push(['challenge'])
      return { status: 'ok', challenge: { payload: 'synthetic-nonce', issuedAt: Date.now(), expiresAt: Date.now() + 60_000 } }
    },
  }
  render(
    MemberAuthScreen,
    {
      status: 'signedOut', session, config, method: 'ton',
      onMethodChange() {}, onBack() {}, onAuthenticated() {},
    },
    (tree) => createElement(TonConnectUIContext.Provider, { value: ui }, tree),
  )
  click('使用 TON Connect 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(calls[0], ['challenge'])
  assert.deepEqual(calls[1], ['parameters', { state: 'ready', value: { tonProof: 'synthetic-nonce' } }])
  assert.deepEqual(calls[2], ['modal'])
  assert.equal(calls.length, 3, 'opening the modal must not cancel the proof request')
})

test('profile shows a verified member and logout, or a guest prompt without sample data', async () => {
  const member = '0x' + '12'.repeat(32)
  const html = render(
    MeScreen, { member: { nickname: '<昵称>' }, onLogout: async () => 'ok' },
    (tree) => createElement(NavContext.Provider, { value: navigation }, tree),
  )
  assert.ok(html.includes('&lt;昵称&gt;'))
  assert.ok(html.includes('检查服务连接'))
  assert.ok(html.includes('退出登录'))
  assert.ok(!html.includes(member))
  const guest = render(
    MeScreen, {},
    (tree) => createElement(NavContext.Provider, { value: navigation }, tree),
  )
  assert.ok(guest.includes('连接钱包'))
  assert.ok(!guest.includes('检查服务连接') && !guest.includes('退出登录'))
  assert.doesNotMatch(guest, /示例钱包|钱包地址|UQ|EQ/)
})

test('profile dispatches navigation and keeps a failed logout visible for retry', async () => {
  render(
    MeScreen, { member: { nickname: 'n' }, onLogout: async () => 'error' },
    (tree) => createElement(NavContext.Provider, { value: navigation }, tree),
  )
  click('我的订单')
  assert.equal(events.at(-1), 'orders')
  await click('退出登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(buttons.find(({ children }) => buttonText(children).includes('退出登录')))
})
