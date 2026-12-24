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
const { MemberAuthScreen } = await import('../src/screens/MemberAuthScreen.tsx')
const { MeScreen } = await import('../src/screens/MeScreen.tsx')
const { makeMemberSession } = await import('../src/memberSession.ts')
const { getLinks } = await import('../src/links.ts')
const { DocSheet } = await import('../src/ui/chrome.tsx')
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

function render(component, props, wrap, hasLinks = false) {
  buttons.length = 0
  events.length = 0
  const tree = createElement(component, props)
  const html = renderToStaticMarkup(wrap ? wrap(tree) : tree)
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
  assert.ok(hasLinks || !html.includes('https://'))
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
  assert.doesNotMatch(html, /<a\b|<iframe|role="link"|tabindex=/i)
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

test('help and policy documents open in a sheet, the website outside the app', (t) => {
  const production = getLinks('mainnet')
  const { website, ...docs } = production
  assert.deepEqual(Object.values(docs).map(({ title, url }) => [title, url]), [
    ['预测规则', 'https://docs.tokenpeak.io/zh-CN/docs/rules/rounds'], ['安全与费用', 'https://docs.tokenpeak.io/zh-CN/docs/safety/funds'],
    ['用户协议', 'https://docs.tokenpeak.io/zh-CN/docs/legal/terms'], ['隐私政策', 'https://docs.tokenpeak.io/zh-CN/docs/legal/privacy'],
  ])
  assert.equal(website, 'https://tokenpeak.io')
  assert.deepEqual(getLinks('testnet'), JSON.parse(JSON.stringify(production).replaceAll('tokenpeak.io', 'tokenpeak.online')))

  const opened = []
  render(MeScreen, { onLogout: async () => 'ok' }, inNavigation)
  globalThis.window = { open: (...params) => opened.push(params) }
  t.after(() => { delete globalThis.window })
  // Without a configured network, as in this test, the links lead to the public site.
  Object.values(docs).forEach(({ title }) => click(title))
  assert.deepEqual(opened, [], 'documents stay in the app')
  click('官方网站')
  assert.deepEqual(opened.splice(0), [[website, '_blank', 'noopener,noreferrer']])

  const closed = []
  const onPage = (tree) => createElement('main', null, createElement('h1', null, '页面'), tree)
  const html = render(DocSheet, { doc: docs.rules, onClose: () => closed.push('closed') }, onPage, true)
  assert.match(html, /<dialog class="sheet doc-sheet" aria-labelledby="doc-title">.*<h2 id="doc-title">预测规则<\/h2>/)
  assert.match(html, /aria-busy="true"><span role="status" aria-atomic="true">正在加载…<\/span>/)
  const frame = html.match(/<iframe .*?>/)[0]
  assert.ok(frame.includes(`src="${docs.rules.url}"`) && frame.includes('title="预测规则"'))
  // A link in the documentation must not replace the whole app.
  assert.equal(frame.match(/sandbox="(.*?)"/)[1], 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox')
  // Telegram opens the same page in a browser and keeps the Mini App.
  const inTelegram = []
  globalThis.window.Telegram = { WebApp: { platform: 'ios', isVersionAtLeast: () => true, openLink: (url) => inTelegram.push(url) } }
  click('在浏览器中打开')
  assert.deepEqual([inTelegram, opened, closed], [[docs.rules.url], [], []])
  click('关闭')
  assert.deepEqual(closed, ['closed'])
  assert.deepEqual(events, [], 'no page of the app opens')
})

test('a completed logout removes the recent pairs and the wallet connection, a failed one keeps them', async (t) => {
  const removed = []
  // The SDK gives its hooks no instance without a window.
  globalThis.window = {}
  globalThis.localStorage = { removeItem: (key) => removed.push(key) }
  t.after(() => {
    delete globalThis.window
    delete globalThis.localStorage
  })
  const ui = { ...walletUi, connected: true, disconnect: async () => { removed.push('wallet') } }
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
  assert.deepEqual(await logout('ok'), ['peak.recent', 'wallet'])
  assert.deepEqual(await logout('unauthorized'), ['peak.recent', 'wallet'])
  ui.connected = false
  assert.deepEqual(await logout('ok'), ['peak.recent'])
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
