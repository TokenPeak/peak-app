import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

// Exercise the real component branches and their button handlers without a browser or wallet SDK instance.
const buttons = []
const events = []
const originalFetch = globalThis.fetch
globalThis.fetch = () => { throw new Error('Network disabled') }
globalThis.document = { documentElement: { dataset: {} } }
globalThis.testFragment = Fragment
globalThis.peakVersionLabel = 'offline'
globalThis.testElement = (tag, props, ...children) => {
  const element = createElement(tag, props, ...children)
  if (tag === 'button') buttons.push(element.props)
  return element
}
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' }
    if (/\.(svg|png)$/.test(url)) {
      return { shortCircuit: true, format: 'module', source: 'export default ' + JSON.stringify(url.split('/').pop()) }
    }
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      fileName: url,
      compilerOptions: {
        module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React,
        jsxFactory: 'globalThis.testElement', jsxFragmentFactory: 'globalThis.testFragment',
      },
    })
    return { shortCircuit: true, format: 'module', source: 'import.meta.env = { PROD: false }\n' + outputText }
  },
})
after(() => {
  hooks.deregister()
  delete globalThis.document
  delete globalThis.testElement
  delete globalThis.testFragment
  delete globalThis.peakVersionLabel
  globalThis.fetch = originalFetch
})

const { NavContext } = await import('../src/nav.tsx')
const { NavProvider } = await import('../src/NavProvider.tsx')
const { default: App, MemberShell } = await import('../src/App.tsx')
const { LoginScreen } = await import('../src/screens/LoginScreen.tsx')
const { makeMemberSession } = await import('../src/memberSession.ts')
const { MeScreen } = await import('../src/screens/MeScreen.tsx')
const { BindWalletScreen } = await import('../src/screens/BindWalletScreen.tsx')
const { MemberWalletsScreen } = await import('../src/screens/MemberWalletsScreen.tsx')
const record = (name) => () => events.push(name)
const navigation = {
  screen: { kind: 'tab', tab: 'me' }, tab: (tab) => events.push(tab), push: ({ kind }) => events.push(kind),
  back: record('back'),
}

function render(component, props) {
  buttons.length = 0
  events.length = 0
  const html = renderToStaticMarkup(createElement(NavContext, { value: navigation }, createElement(component, props)))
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
  button.onClick()
  return events.at(-1)
}

const payment = '0:' + '33'.repeat(32)
const address = '0:' + '44'.repeat(32)
function props(status, overrides = {}) {
  return {
    view: { status, address, wallets: { payment, receiving: null }, role: 'receiving' },
    network: 'testnet', connected: true, canBind: true,
    onStart: (role) => events.push(role), onCancel: record('cancel'), onRefresh: record('refresh'),
    onConnect: record('connect'), onConfirm: record('confirm'), onDisconnect: record('disconnect'),
    ...overrides,
  }
}

const origin = 'https://app.tokenpeak.online'
const config = {
  appOrigin: origin, origin: 'https://api.tokenpeak.online', network: 'testnet', chain: '-3',
  profileFields: ['subject', 'display'], expiryMs: () => null,
}

test('the app stays open without a member service, in a browser and in Telegram', (t) => {
  t.after(() => { delete globalThis.window })
  for (const Telegram of [undefined, { WebApp: { platform: 'test', initData: 'offline-only' } }]) {
    globalThis.window = { location: new URL(origin + '/#/market'), Telegram }
    assert.ok(!render(App, {}).includes('欢迎来到 Peak'))
  }
})

test('a configured member service keeps deep links behind login, with a separate original coin mark', (t) => {
  t.after(() => { delete globalThis.window })
  let reads = 0
  let requests = 0
  t.mock.method(globalThis, 'fetch', () => { requests++; throw new Error('Network disabled') })
  for (const hash of ['', '#/market', '#/me', '#/verified']) {
    globalThis.window = { location: new URL(origin + '/' + hash) }
    if (hash) globalThis.window.Telegram = { WebApp: { platform: 'test', get initData() { reads++; return '' } } }
    const html = render(() => createElement(NavProvider, null, createElement(MemberShell, { config })), {})
    assert.ok(html.includes('欢迎来到 Peak') && html.includes('继续即表示你同意《服务条款》和《隐私政策》'))
    assert.ok(html.includes('logo-word.svg') && html.includes('aria-label="Peak"'))
    const art = html.slice(html.indexOf('class="login-visual"'), html.indexOf('<h1'))
    assert.match(art, /<img [^>]*login-visual-1-blank\.png[^>]*>.*class="icon login-coin"[^>]*logo-mark\.svg/)
    assert.equal(buttons.length, 1)
  }
  assert.equal(reads, 0)
  assert.equal(requests, 0)
})

test('starting uses the existing member session once and keeps a rejected login on screen', async (t) => {
  globalThis.window = { location: new URL(origin), Telegram: { WebApp: { platform: 'test', initData: 'offline-only' } } }
  t.after(() => { delete globalThis.window })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (request) => {
    requests.push(request)
    return Response.json({ code: 40102, message: 'untrusted response', data: null })
  })
  const states = []
  const session = makeMemberSession(config, ({ status }) => states.push(status))
  t.after(session.dispose)
  const attempts = []
  const onLogin = () => attempts.push(session.login())
  render(LoginScreen, { status: 'signedOut', onLogin })
  assert.equal(requests.length, 0)
  click('使用 Telegram 开始')
  click('使用 Telegram 开始')
  assert.equal(states.at(-1), 'loading')
  assert.ok(render(LoginScreen, { status: 'loading', onLogin }).includes('正在登录'))
  assert.ok(buttons[0].disabled && buttons[0]['aria-busy'])
  await Promise.all(attempts)
  assert.equal(requests.length, 1)
  assert.ok(requests[0].method === 'POST' && requests[0].url === 'https://api.tokenpeak.online/api/auth/telegram')
  assert.deepEqual(states, ['loading', 'launchRejected'])
  const rejected = render(LoginScreen, { status: states.at(-1), onLogin })
  assert.ok(rejected.includes('请重新打开小程序') && !rejected.includes('untrusted response'))
  assert.ok(!buttons[0].disabled && !session.getWalletApi())
})

test('login failures keep an accessible status and a manual retry', () => {
  for (const status of ['missingLaunch', 'expired', 'incomplete', 'unauthorized', 'unavailable', 'error', 'timeout']) {
    const html = render(LoginScreen, { status, onLogin: record('retry') })
    assert.match(html, /role="status"[^>]*>[^<]+<\/p>/)
    assert.equal(click('使用 Telegram 开始'), 'retry')
  }
})

test('the login button describes the consent text without a placeholder policy destination', () => {
  const html = render(LoginScreen, { status: 'signedOut', onLogin: record('login') })
  assert.equal(buttons.length, 1)
  assert.equal(buttons[0]['aria-describedby'], 'login-terms')
  assert.match(html, /<p [^>]*id="login-terms"[^>]*>继续即表示你同意《服务条款》和《隐私政策》<\/p>/)
  assert.doesNotMatch(html, /<a\b|role="link"|tabindex=/i)
})

test('the loading announcement is mounted before the request and outside the busy button', () => {
  for (const status of ['signedOut', 'loading', 'timeout', 'loading', 'launchRejected']) {
    const html = render(LoginScreen, { status, onLogin: record('login') })
    const button = html.match(/<button\b.*?<\/button>/)?.[0]
    assert.ok(button)
    assert.doesNotMatch(button, /role="status"|aria-live=/)
    assert.equal(buttons[0].disabled, status === 'loading')
    assert.equal(buttons[0]['aria-busy'], status === 'loading')
    const beforeButton = html.slice(0, html.indexOf('<button'))
    const region = beforeButton.match(/<span class="sr-only"><span role="status" aria-atomic="true">([^<]*)<\/span><\/span>/)
    assert.ok(region)
    assert.equal(region[1], status === 'loading' ? '正在登录…' : '')
    assert.equal(buttons[0]['aria-label'] ?? buttonText(buttons[0].children), '使用 Telegram 开始')
  }
})

test('profile shows the member or the labelled sample, never a mix', () => {
  const html = render(MeScreen, { member: { nickname: '<昵称>', wallets: null } })
  assert.ok(html.includes('&lt;昵称&gt;') && html.includes('检查服务连接') && !html.includes('示例钱包'))
  assert.equal(click('查看钱包'), 'payout')
  assert.equal(click('我的订单'), 'orders')
  const bound = render(MeScreen, { member: { nickname: 'n', wallets: { payment, receiving: null } } })
  assert.ok(bound.includes('付款钱包地址 ' + payment) && bound.includes('未绑定'))
  const sample = render(MeScreen, {})
  assert.ok(sample.includes('示例钱包地址') && !sample.includes('检查服务连接'))
})

test('wallets offer login and retries, preserve full addresses and dispatch the selected role only', () => {
  render(MemberWalletsScreen, props('signedOut'))
  assert.equal(click('前往登录'), 'me')
  render(MemberWalletsScreen, props('error'))
  assert.equal(click('重新查询'), 'refresh')
  assert.ok(render(MemberWalletsScreen, props('ready')).includes(payment))
  assert.equal(click('更换付款钱包'), 'payment')
  assert.equal(click('绑定收款钱包'), 'receiving')
  assert.ok(!render(MemberWalletsScreen, props('ready', { canBind: false })).includes('更换付款钱包'))
})

test('proof, confirmation, uncertain result and saved screens never submit on render', () => {
  render(BindWalletScreen, props('ready'))
  assert.equal(click('断开当前钱包'), 'disconnect')
  render(BindWalletScreen, props('ready', { connected: false }))
  assert.equal(click('连接钱包并签名验证'), 'connect')
  render(BindWalletScreen, props('connecting'))
  assert.equal(click('取消验证'), 'cancel')
  const confirm = render(BindWalletScreen, props('confirm'))
  assert.ok(confirm.includes(address) && confirm.includes(payment) && confirm.includes('已受理订单'))
  assert.equal(click('确认绑定收款钱包'), 'confirm')
  assert.ok(!render(BindWalletScreen, props('confirm', { connected: false })).includes('确认绑定收款钱包'))
  render(BindWalletScreen, props('submitting'))
  assert.ok(buttons.every(({ disabled }) => disabled))
  render(BindWalletScreen, props('unknown'))
  assert.equal(click('刷新钱包核对结果'), 'refresh')
  for (const status of ['idle', 'unconfigured', 'wrongNetwork', 'expiredProof', 'invalidProof', 'sameWallet',
    'domainRejected', 'badAddress', 'cancelled']) {
    const html = render(BindWalletScreen, props(status))
    assert.ok(!html.includes('收款钱包已绑定') && !html.includes('确认绑定收款钱包'))
  }
  assert.ok(render(BindWalletScreen, props('saved')).includes('收款钱包已绑定'))
  assert.equal(click('完成'), 'cancel')
})
