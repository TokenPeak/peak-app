import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'
import { watchUpdates } from '../src/update.ts'

// The prompt for a newly deployed version, with synthetic responses and a synthetic Telegram popup.
const originalFetch = globalThis.fetch
let deployed, requests, popups, opened, ui, page
after(() => {
  mock.timers.reset()
  globalThis.fetch = originalFetch
  delete globalThis.window
  delete globalThis.document
})
beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  deployed = { version: '1.0.2' }
  requests = []
  popups = []
  opened = []
  ui = { modalState: { status: 'closed' } }
  page = { visibilityState: 'visible', busy: null }
  globalThis.fetch = async (request) => {
    requests.push(request)
    return deployed === null ? new Response('<!doctype html>') : Response.json(deployed)
  }
  globalThis.document = {
    get visibilityState() { return page.visibilityState },
    querySelector: () => page.busy,
    addEventListener: (type, listener) => { page[type] = listener },
  }
  globalThis.window = {
    location: {
      origin: 'https://app.example.invalid', href: 'https://app.example.invalid/?ref=1&v=old#/round/open',
      replace: (url) => { opened.push(new URL(url)) },
    },
    Telegram: { WebApp: {
      platform: 'ios',
      isVersionAtLeast: () => true,
      showPopup: (params, callback) => popups.push({ ...params, press: (id) => callback(id) }),
    } },
  }
})
const settle = () => new Promise((resolve) => setImmediate(resolve))
const wait = async (ms) => {
  mock.timers.tick(ms)
  for (let turn = 0; turn < 5; turn += 1) await settle()
}
const nextCheck = () => wait(60_000)
// The next check finds the version and a second one confirms it 20 seconds later.
const deploy = async (version) => {
  deployed = { version }
  await nextCheck()
  await wait(20_000)
}

test('a new version asks once and opens the same page again only after the update button', async () => {
  watchUpdates(ui, '1.0.2')
  await nextCheck()
  assert.equal(requests[0].url, 'https://app.example.invalid/version.json')
  assert.equal(requests[0].cache, 'no-store')
  assert.equal(popups.length, 0, 'the same version')

  await deploy('1.0.3')
  await nextCheck()
  assert.equal(popups.length, 1, 'no second popup while the first is open')
  const { title, message, buttons, press } = popups[0]
  assert.deepEqual(buttons, [{ id: 'confirm', text: '立即更新' }, { text: '暂不更新' }])
  assert.ok(title.length <= 64 && message.length <= 256, 'the limits of Telegram popups')
  assert.equal(opened.length, 0)
  press('confirm')
  await settle()
  assert.equal(opened.length, 1)
  const [{ origin, pathname, hash, searchParams }] = opened
  assert.deepEqual([origin + pathname, hash, searchParams.get('ref')], ['https://app.example.invalid/', '#/round/open', '1'])
  // The address must differ, or the browser only jumps to the hash and keeps the old version.
  assert.ok(searchParams.get('v') && searchParams.get('v') !== 'old')
})

test('a declined version stays quiet until another one is deployed', async () => {
  watchUpdates(ui, '1.0.2')
  await deploy('1.0.3')
  popups[0].press('')
  await nextCheck()
  await nextCheck()
  assert.equal(popups.length, 1)
  await deploy('1.0.4')
  assert.equal(popups.length, 2)
  assert.equal(opened.length, 0)
})

test('the question waits for a sheet, the wallet list, a running action or another popup', async () => {
  watchUpdates(ui, '1.0.2')
  deployed = { version: '1.0.3' }
  page.busy = {}
  await nextCheck()
  page.busy = null
  ui.modalState = { status: 'opened' }
  await nextCheck()
  ui.modalState = { status: 'closed' }
  page.visibilityState = 'hidden'
  await nextCheck()
  assert.equal(popups.length + requests.length, 0)

  // Telegram throws while another popup is open. That is not an answer.
  page.visibilityState = 'visible'
  const { showPopup } = globalThis.window.Telegram.WebApp
  globalThis.window.Telegram.WebApp.showPopup = () => { throw new Error('synthetic') }
  await nextCheck()
  globalThis.window.Telegram.WebApp.showPopup = showPopup
  page.visibilitychange()
  await nextCheck()
  assert.equal(popups.length, 1)
})

test('a failed or malformed answer never asks', async () => {
  watchUpdates(ui, '1.0.2')
  for (const answer of [null, {}, { version: 3 }, { version: '' }, []]) {
    deployed = answer
    await nextCheck()
  }
  globalThis.fetch = async () => { throw new Error('synthetic') }
  await nextCheck()
  assert.equal(requests.length, 5)
  assert.equal(popups.length, 0)
})

test('an ordinary browser asks with its own confirm', async () => {
  delete globalThis.window.Telegram
  const messages = []
  globalThis.window.confirm = (message) => { messages.push(message); return messages.length > 1 }
  watchUpdates(ui, '1.0.2')
  await deploy('1.0.3')
  await nextCheck()
  assert.equal(messages.length, 1)
  assert.match(messages[0], /^Peak 已更新。/)
  await deploy('1.0.4')
  assert.equal(opened.length, 1)
})

test('a new version is confirmed 20 seconds later, once the page itself has switched too', async () => {
  watchUpdates(ui, '1.0.2')
  deployed = { version: '1.0.3' }
  await wait(60_000)
  assert.equal(popups.length, 0)
  await wait(19_999)
  assert.equal(popups.length, 0)
  await wait(1)
  assert.equal(popups.length, 1)
  popups[0].press('')

  // A deployment that was switched back in the meantime is never offered.
  deployed = { version: '1.0.4' }
  await wait(40_000)
  deployed = { version: '1.0.2' }
  await wait(20_000)
  await nextCheck()
  assert.equal(popups.length, 1)
})
