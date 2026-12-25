import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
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
const hooks = registerHooks({
  load(url, context, next) {
    const loaded = next(url, context)
    if (!url.endsWith('/src/screens/MemberAuthScreen.tsx')) return loaded
    // Static rendering runs no state updates, so the code sheet and its countdown start from test values.
    const source = String(loaded.source)
      .replace('useState(false)', 'useState(globalThis.testCode?.isOpen ?? false)')
      .replace('useState(0)', 'useState(globalThis.testCode?.resendAt ?? 0)')
    assert.equal(source.split('testCode').length, 3)
    return { ...loaded, source }
  },
})
after(() => {
  hooks.deregister()
  unloadComponents()
  delete globalThis.document
  delete globalThis.peakVersionLabel
})

const { NavContext } = await import('../src/nav.tsx')
const { NavProvider } = await import('../src/NavProvider.tsx')
const { MemberShell } = await import('../src/App.tsx')
const { LoginScreen } = await import('../src/screens/LoginScreen.tsx')
const { MemberAuthScreen } = await import('../src/screens/MemberAuthScreen.tsx')
const { MeScreen } = await import('../src/screens/MeScreen.tsx')
const { makeMemberSession } = await import('../src/memberSession.ts')
const { getLinks } = await import('../src/links.ts')
const { setCurrency } = await import('../src/currency.ts')
const { Toast } = await import('../src/ui/chrome.tsx')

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

function render(component, props, wrap, hasPhoto = false) {
  buttons.length = 0
  events.length = 0
  const tree = createElement(component, props)
  const html = renderToStaticMarkup(wrap ? wrap(tree) : tree)
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
  assert.ok(hasPhoto || !html.includes('https://'))
  assert.equal(events.length, 0)
  return html
}

// No wallet is connected. The member shell reads the wallet to ask for one after a login.
const walletUi = { connector: { wallet: null, onStatusChange: () => () => {} }, account: null, wallet: null, onStatusChange: () => () => {} }
const withWallet = (tree) => createElement(TonConnectUIContext.Provider, { value: walletUi }, tree)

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
  assert.deepEqual(buttons.map((button) => buttonText(button.children)), ['立即开始', '服务条款', '隐私政策'])
  assert.equal(buttons[0]['aria-describedby'], 'login-terms')
  assert.equal(buttons[0]['aria-label'], undefined)
  assert.match(html, /<p [^>]*id="login-terms"[^>]*>继续即表示你同意<span>《<button type="button">服务条款<\/button>》<\/span>和<span>《<button type="button">隐私政策<\/button>》<\/span><\/p>/)
  assert.doesNotMatch(html, /<a\b|role="link"|tabindex=/i)
  assert.ok(html.includes('logo-word.svg'))
  assert.ok(!html.includes('钱包'))
  assert.ok(!html.includes('请在 Telegram'))
  assert.equal(buttons[0].disabled, undefined)
  click('立即开始')
  assert.deepEqual(events, ['start'])
})

test('a configured member service offers Email, Telegram and TON logins, not guest browsing or wallet binding', () => {
  for (const hash of ['', '#/market', '#/me', '#/connect']) {
    globalThis.window = { location: new URL(origin + '/' + hash) }
    try {
      const html = render(MemberShell, { config }, (tree) => withWallet(createElement(NavProvider, null, tree)))
      assert.ok(html.includes('placeholder="请输入电子邮箱"'))
      const labels = buttons.map(({ children, 'aria-label': name }) => name ?? buttonText(children))
      assert.deepEqual(labels, ['发送验证码', '使用 Telegram 登录', '使用 TON Connect 登录', '服务条款', '隐私政策'])
      assert.ok(buttons.every(({ disabled }) => !disabled))
      assert.ok(!html.includes('立即开始'))
      assert.ok(!html.includes('绑定钱包') && !html.includes('收款钱包') && !html.includes('付款钱包'))
    } finally {
      delete globalThis.window
    }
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
  render(MemberShell, { config }, (tree) => withWallet(createElement(NavProvider, null, tree)))
  assert.equal(requests.length, 0)
  const session = makeMemberSession(config)
  t.after(() => session.dispose())
  render(MemberAuthScreen, { status: 'signedOut', session, config })
  click('使用 Telegram 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://api.tokenpeak.online/api/auth/telegram')
  assert.equal(await requests[0].text(), JSON.stringify({ initData: 'synthetic%2Bdata=one' }))
})

test('a successful login makes the member session ready', async (t) => {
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
  render(MemberAuthScreen, { status: 'signedOut', session, config })
  click('使用 Telegram 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(session.getState().status, 'ready')
})

test('member login results are toasts and never expose server responses', async () => {
  const notices = {
    outside: '请在 Telegram 小程序内使用 Telegram 登录',
    missingLaunch: '登录信息无效或已过期，请重新打开小程序',
    launchRejected: '登录信息无效或已过期，请重新打开小程序',
    expired: '登录已失效，请重新登录',
    unauthorized: '登录已失效，请重新登录',
    incomplete: '无法确认登录结果，请重试',
    unavailable: '登录服务暂不可用，请稍后重试',
    domainRejected: '登录服务未允许本站域名，暂不能用钱包登录',
    disabled: '账号已停用，无法登录',
    invalidCode: '验证码错误或已失效，请重新获取',
    badEmail: '邮箱格式不正确',
    rateLimited: '操作过于频繁，请稍后再试',
    invalidProof: '钱包签名未通过验证，请重新连接钱包',
    badAddress: '钱包签名未通过验证，请重新连接钱包',
    challengeInvalid: '钱包验证已失效，请重新连接钱包',
    error: '登录失败，请重试',
  }
  for (const [status, notice] of Object.entries(notices)) {
    const session = { ...noopSession, loginTelegram: async () => ({ status, message: 'synthetic response' }) }
    const html = render(MemberAuthScreen, { status, session, config })
    assert.ok(!html.includes(notice), 'the page itself shows only progress')
    await click('使用 Telegram 登录')
    const toast = renderToStaticMarkup(createElement(Toast))
    assert.ok(toast.includes(`<span class="toast">${notice}</span>`), status)
    assert.ok(!toast.includes('synthetic response'))
  }
  render(MemberAuthScreen, { status: 'signedOut', session: noopSession, config: { ...config, domain: '' } })
  await click('使用 TON Connect 登录')
  assert.ok(renderToStaticMarkup(createElement(Toast)).includes('当前环境未配置 TON Connect 登录'))
})

test('the code sheet offers a new code after 60 seconds and explains a missing one in a native popup', (t) => {
  const popups = []
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  globalThis.window = {
    Telegram: { WebApp: { platform: 'ios', isVersionAtLeast: () => true, showPopup: (params) => popups.push(params) } },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.testCode
  })
  const renderCode = (waitMs) => {
    globalThis.testCode = { isOpen: true, resendAt: Date.now() + waitMs }
    render(MemberAuthScreen, { status: 'signedOut', session: noopSession, config })
    const { children, disabled } = buttons.at(buttons.findIndex((button) => button.className === 'code-help') + 1)
    return [buttonText(children), disabled]
  }
  assert.deepEqual(renderCode(60_000), ['60 秒后重新发送', true])
  assert.deepEqual(renderCode(1), ['1 秒后重新发送', true])
  assert.deepEqual(renderCode(0), ['重新发送', false])
  assert.deepEqual(renderCode(-60_000), ['重新发送', false])

  click('未收到验证码？')
  assert.equal(popups.length, 1)
  const [{ title, message, buttons: actions }] = popups
  assert.deepEqual(actions, [{ text: '我已知晓' }])
  // Telegram's limits.
  assert.ok(title.length <= 64 && message.length <= 256)
  for (const hint of ['邮箱地址', '垃圾邮件', '刷新']) assert.ok(message.includes(hint), hint)
})

test('TON login starts a challenge, prepares the proof and opens the wallet modal', async () => {
  const calls = []
  const ui = {
    ...walletUi,
    onModalStateChange: () => () => {},
    setConnectRequestParameters: (value) => calls.push(['parameters', value]),
    openModal: async () => calls.push(['modal']),
    getWallets: async () => [],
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
    { status: 'signedOut', session, config },
    (tree) => createElement(TonConnectUIContext.Provider, { value: ui }, tree),
  )
  click('使用 TON Connect 登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(calls[0], ['challenge'])
  assert.deepEqual(calls[1], ['parameters', { state: 'ready', value: { tonProof: 'synthetic-nonce' } }])
  assert.deepEqual(calls[2], ['modal'])
  assert.equal(calls.length, 3, 'opening the modal must not cancel the proof request')
})

const inNavigation = (tree, ui = walletUi) => createElement(
  TonConnectUIContext.Provider, { value: ui }, createElement(NavContext.Provider, { value: navigation }, tree),
)

test('profile shows the account of the login method, or a guest prompt without sample data', (t) => {
  // The launch data stays the same for every login inside Telegram.
  globalThis.window = {
    Telegram: { WebApp: { platform: 'ios', initDataUnsafe: { user: { first_name: '启动数据', photo_url: 'https://t.me/photo.jpg' } } } },
  }
  t.after(() => { delete globalThis.window })
  const show = (member) => {
    const html = render(MeScreen, { member, onLogout: async () => 'ok' }, inNavigation, true)
    assert.ok(!html.includes('检查服务连接'), 'the connection status is on the market home')
    assert.ok(buttons.some(({ 'aria-label': name }) => name === '退出登录'))
    return { name: html.match(/<h1><span class="sr-only">我的设置，<\/span><bdi>(.*?)<\/bdi><\/h1>/)[1], html }
  }
  const telegram = show({ nickname: '<昵称>', method: 'telegram', account: '' })
  assert.equal(telegram.name, '&lt;昵称&gt;')
  assert.ok(telegram.html.includes('src="https://t.me/photo.jpg"') && !telegram.html.includes('avatar-logo'))
  assert.equal(show({ nickname: '', method: 'telegram', account: '' }).name, '启动数据')

  for (const [member, name] of [
    [{ nickname: '服务端昵称', method: 'email', account: 'someone@example.invalid' }, 'someone@example.invalid'],
    [{ nickname: '', method: 'ton', account: 'Gram Wallet' }, '通过 Gram Wallet 登录'],
    [{ nickname: '', method: 'ton', account: '' }, '通过 TON 钱包 登录'],
  ]) {
    const other = show(member)
    assert.equal(other.name, name)
    assert.ok(other.html.includes('class="avatar-logo"'))
    assert.doesNotMatch(other.html, /t\.me|启动数据|avatar\.svg/)
  }

  delete globalThis.window
  const guest = show(undefined)
  assert.equal(guest.name, '昵称')
  assert.ok(guest.html.includes('连接钱包'))
  assert.doesNotMatch(guest.html, /示例钱包|钱包地址|UQ|EQ/)
})

test('the currency row shows the currency the prices use', (t) => {
  t.after(() => setCurrency({ code: 'usd', name: 'US Dollar', unit: '$', isFiat: true, rate: 1 }))
  const getRow = () => render(MeScreen, { onLogout: async () => 'ok' }, inNavigation).match(/默认货币.*?<\/button>/)[0]
  assert.match(getRow(), /USD<bdi>\$<\/bdi>/)
  setCurrency({ code: 'cny', name: 'Chinese Yuan', unit: '¥', isFiat: true, rate: 6.7 })
  assert.match(getRow(), /CNY<bdi>¥<\/bdi>/)
  // A symbol that only repeats the code is left out.
  setCurrency({ code: 'btc', name: 'Bitcoin', unit: 'BTC', isFiat: false, rate: 0.00001 })
  assert.match(getRow(), /BTC</)
  assert.doesNotMatch(getRow(), /<bdi>/)
})

test('help and policy rows open their documents outside the app', (t) => {
  const opened = []
  render(MeScreen, { onLogout: async () => 'ok' }, inNavigation)
  globalThis.window = { open: (...params) => opened.push(params) }
  t.after(() => { delete globalThis.window })
  const labels = ['预测规则', '安全与费用', '用户协议', '隐私政策', '官方网站']
  labels.forEach(click)
  // Without a configured network, as in this test, the links lead to the public site.
  const production = getLinks('mainnet')
  assert.deepEqual(opened.map(([url]) => url), Object.values(production))
  assert.ok(opened.every(([, target, features]) => target === '_blank' && features === 'noopener,noreferrer'))
  // Telegram opens them in the browser it chooses and keeps the Mini App.
  const inTelegram = []
  globalThis.window.Telegram = { WebApp: { platform: 'ios', isVersionAtLeast: () => true, openLink: (url) => inTelegram.push(url) } }
  labels.forEach(click)
  assert.deepEqual(inTelegram, Object.values(production))
  assert.equal(opened.length, labels.length)
  assert.deepEqual(events, [], 'no page of the app opens')

  inTelegram.length = 0
  render(LoginScreen, { onStart: () => events.push('start') })
  click('服务条款')
  click('隐私政策')
  assert.deepEqual(inTelegram, [production.terms, production.privacy])
  assert.deepEqual(events, [], 'reading the terms does not start the app')

  assert.deepEqual(Object.values(production), [
    'https://docs.tokenpeak.io/zh-CN/docs/rules/rounds', 'https://docs.tokenpeak.io/zh-CN/docs/safety/funds',
    'https://docs.tokenpeak.io/zh-CN/docs/legal/terms', 'https://docs.tokenpeak.io/zh-CN/docs/legal/privacy', 'https://tokenpeak.io',
  ])
  assert.deepEqual(Object.values(getLinks('testnet')), Object.values(production).map((url) => url.replace('tokenpeak.io', 'tokenpeak.online')))
})

test('a completed logout removes the recent pairs, the asset view and the wallet connection, a failed one keeps them', async (t) => {
  const removed = []
  // The SDK gives its hooks no instance without a window.
  globalThis.window = {}
  const bridge = 'ton-connect-storage_bridge-connection'
  globalThis.localStorage = { [bridge]: 'synthetic', 'peak.theme': 'dark', removeItem: (key) => removed.push(key) }
  t.after(() => {
    delete globalThis.window
    delete globalThis.localStorage
  })
  const ui = { ...walletUi, connector: { wallet: {} }, disconnect: async () => { removed.push('wallet') } }
  const logout = async (result) => {
    render(
      MeScreen, { member: { nickname: 'n', method: 'telegram', account: '' }, onLogout: async () => result },
      (tree) => inNavigation(tree, ui),
    )
    click('退出登录')
    await new Promise((resolve) => setTimeout(resolve, 0))
    return removed.splice(0)
  }
  assert.deepEqual(await logout('error'), [])
  assert.deepEqual(await logout('ok'), ['peak.recent', 'peak.assets', 'wallet', bridge])
  assert.deepEqual(await logout('unauthorized'), ['peak.recent', 'peak.assets', 'wallet', bridge])
  // A connection that is still being restored must not come back after the logout either.
  ui.connector.wallet = null
  assert.deepEqual(await logout('ok'), ['peak.recent', 'peak.assets', bridge])
})

test('profile dispatches navigation and keeps a failed logout visible for retry', async () => {
  render(
    MeScreen, { member: { nickname: 'n', method: 'telegram', account: '' }, onLogout: async () => 'error' },
    (tree) => createElement(NavContext.Provider, { value: navigation }, tree),
  )
  click('我的订单')
  assert.equal(events.at(-1), 'orders')
  await click('退出登录')
  await new Promise((resolve) => setTimeout(resolve, 0))
  click('退出登录')
})
