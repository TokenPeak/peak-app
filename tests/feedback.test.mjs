import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './helpers/tsx-loader.mjs'

// The shared toast and bottom sheet. Node has no DOM: opening, focus and Escape need a browser check.
globalThis.document = { documentElement: { dataset: {} } }
const unloadComponents = loadComponents()
let dialog
globalThis.testElement = (tag, props, ...children) => {
  const element = createElement(tag, props, ...children)
  if (tag === 'dialog') dialog = element.props
  return element
}
after(() => {
  unloadComponents()
  delete globalThis.document
  delete globalThis.window
})
const { showToast } = await import('../src/toast.ts')
const { Sheet, Toast } = await import('../src/ui/chrome.tsx')
const { default: App } = await import('../src/App.tsx')

const region = (content) => `<div class="toast-region"><span role="status" aria-atomic="true">${content}</span></div>`
const readToast = () => renderToStaticMarkup(createElement(Toast))

test('a toast is announced, replaced by the next one and gone after 3 seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The live region exists before the first toast, or screen readers miss it.
  assert.equal(readToast(), region(''))
  showToast('<已复制>')
  assert.equal(readToast(), region('<span class="toast">&lt;已复制&gt;</span>'))
  t.mock.timers.tick(2000)
  showToast('已保存')
  assert.equal(readToast(), region('<span class="toast">已保存</span>'))
  // The timer of the first toast must not hide the second.
  t.mock.timers.tick(2999)
  assert.ok(readToast().includes('已保存'))
  t.mock.timers.tick(1)
  assert.equal(readToast(), region(''))
  // A long message stays 150 ms per character.
  const long = '字'.repeat(30)
  showToast(long)
  t.mock.timers.tick(4499)
  assert.ok(readToast().includes(long))
  t.mock.timers.tick(1)
  assert.equal(readToast(), region(''))
  // Progress stays until its result; an empty text hides it.
  showToast('正在发送…', 20_000)
  t.mock.timers.tick(19_999)
  assert.ok(readToast().includes('正在发送…'))
  showToast('')
  assert.equal(readToast(), region(''))
})

test('the app mounts the toast region exactly once', () => {
  globalThis.window = { location: new URL('https://app.example.invalid/#/market') }
  const html = renderToStaticMarkup(createElement(App))
  assert.equal(html.split('toast-region').length, 2)
  assert.ok(html.includes(region('')))
})

test('a sheet closes from the backdrop or Escape, and a locked one only when the browser forces it', () => {
  const render = (props) => {
    const closed = []
    const html = renderToStaticMarkup(createElement(Sheet, { titleId: 'sample-title', onClose: () => closed.push('closed'), ...props },
      createElement('h2', { id: 'sample-title' }, '标题')))
    return { closed, html }
  }
  const backdrop = {}
  const cancel = () => {
    let isPrevented = false
    dialog.onCancel({ preventDefault: () => { isPrevented = true } })
    return isPrevented
  }

  const { closed, html } = render({ className: 'code-sheet' })
  assert.equal(html, '<dialog class="sheet code-sheet" aria-labelledby="sample-title"><h2 id="sample-title">标题</h2>' + region('') + '</dialog>',
    'the page is inert below a sheet, so the sheet shows the toasts')
  dialog.onClick({ target: {}, currentTarget: backdrop })
  assert.deepEqual(closed, [], 'a click on the content keeps the sheet open')
  dialog.onClick({ target: backdrop, currentTarget: backdrop })
  assert.deepEqual(closed, ['closed'])
  assert.equal(cancel(), false)
  // StrictMode closes and reopens the dialog; its late close event finds the dialog open again.
  dialog.onClose({ currentTarget: { open: true } })
  assert.equal(closed.length, 1)
  dialog.onClose({ currentTarget: { open: false } })
  assert.equal(closed.length, 2)

  const locked = render({ isLocked: true })
  assert.match(locked.html, /^<dialog class="sheet" /)
  dialog.onClick({ target: backdrop, currentTarget: backdrop })
  assert.equal(cancel(), true)
  assert.deepEqual(locked.closed, [])
  dialog.onClose({ currentTarget: { open: false } })
  assert.deepEqual(locked.closed, ['closed'], 'the page must learn that a locked sheet is gone')
})

test('inside Telegram the header and bottom bar take the brand color, only where the version supports it', async (t) => {
  const { startTelegram } = await import('../src/telegram.ts')
  const { document } = globalThis
  t.after(() => {
    globalThis.document = document
    delete globalThis.getComputedStyle
    delete globalThis.window
  })
  const start = async (minor, color = ' #6448e7') => {
    const bars = {}
    globalThis.window = { Telegram: { WebApp: {
      platform: 'ios', isVersionAtLeast: (version) => version.split('.').reduce((total, part) => total * 100 + Number(part), 0) <= minor,
      setHeaderColor: (value) => { bars.header = value }, setBottomBarColor: (value) => { bars.bottom = value },
    } } }
    globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--action' ? color : '') })
    globalThis.document = {
      documentElement: {}, addEventListener() {}, createElement: () => ({}), head: { append: (script) => script.onload() },
    }
    await startTelegram(0)
    return bars
  }
  assert.deepEqual(await start(710), { header: '#6448e7', bottom: '#6448e7' })
  assert.deepEqual(await start(709), { header: '#6448e7' })
  // Telegram's script throws for a free color below 6.9 and for an empty one, which would stop the app from starting.
  assert.deepEqual(await start(608), {})
  assert.deepEqual(await start(900, ''), {})
})

test("a late Telegram script still replaces the page's back button, and the launch data outlives the page address", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { startTelegram, useTelegramBack } = await import('../src/telegram.ts')
  const { document } = globalThis
  t.after(() => {
    globalThis.document = document
    delete globalThis.getComputedStyle
    delete globalThis.window
  })
  const session = {}
  let script
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })
  globalThis.document = { documentElement: {}, addEventListener() {}, createElement: () => ({}), head: { append: (added) => { script = added } } }
  globalThis.window = {
    location: { hash: '#tgWebAppData=query_id%3Dsynthetic%26hash%3D1&tgWebAppVersion=8.0&tgWebAppPlatform=ios' },
    sessionStorage: { setItem: (key, value) => { session[key] = value } },
  }
  const isNative = () => renderToStaticMarkup(createElement(() => String(useTelegramBack(() => {})))) === 'true'
  const started = startTelegram(3000)
  t.mock.timers.tick(3000)
  await started
  assert.equal(isNative(), false, 'the app starts without waiting any longer')
  // Telegram's script reads this entry when the address no longer has the launch parameters.
  assert.deepEqual(JSON.parse(session.__telegram__initParams),
    { tgWebAppData: 'query_id=synthetic&hash=1', tgWebAppVersion: '8.0', tgWebAppPlatform: 'ios' })

  const calls = []
  globalThis.window.Telegram = { WebApp: {
    platform: 'ios', isVersionAtLeast: (version) => version === '6.1',
    BackButton: { onClick: () => calls.push('onClick'), show() {}, hide: () => calls.push('hide') },
  } }
  script.onload()
  assert.equal(isNative(), true)
  assert.deepEqual(calls, ['onClick', 'hide'])

  // An ordinary browser stores nothing.
  delete session.__telegram__initParams
  delete globalThis.window.Telegram
  globalThis.window.location.hash = '#/round/open'
  startTelegram(3000)
  t.mock.timers.tick(3000)
  assert.deepEqual(session, {})
})
