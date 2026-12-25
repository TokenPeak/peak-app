import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CHAIN, UserRejectsError, WalletWrongNetworkError } from '@tonconnect/ui-react'
import { cancelWalletWait, connectWallet } from '../src/walletPrompt.ts'
import { useToast } from '../src/toast.ts'

// Connecting a wallet on the current page, with a synthetic TON Connect UI. Nothing is requested or signed.
after(() => delete globalThis.window)

const readToast = () => renderToStaticMarkup(createElement(() => useToast()?.text ?? ''))
let calls, alerts, listeners
const modals = new Set()
const setModal = (state) => [...modals].forEach((listener) => listener(state))
// The back button registration lives as long as the wallet list is open.
afterEach(() => setModal({ status: 'closed', closeReason: null }))
beforeEach(() => {
  calls = []
  alerts = []
  listeners = new Set()
  globalThis.window = { alert: (text) => alerts.push(text) }
})
function makeUi(change = {}) {
  return {
    connected: false,
    disconnect: async () => { calls.push('disconnect') },
    setConnectRequestParameters: (value) => calls.push(['parameters', value]),
    openModal: async () => { calls.push('open') },
    closeModal: () => calls.push('close'),
    onModalStateChange(listener) {
      modals.add(listener)
      return () => modals.delete(listener)
    },
    connector: {
      onStatusChange(onWallet, onError) {
        const listener = { onWallet, onError }
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    ...change,
  }
}
const getListener = () => [...listeners][0]

test('connecting opens the wallet list in place, without a login proof, and reports the result once', async () => {
  await connectWallet(makeUi(), 'testnet')
  assert.deepEqual(calls, [['parameters', null], 'open'])
  // A disconnect event is not a result.
  getListener().onWallet(null)
  assert.equal(listeners.size, 1)
  getListener().onWallet({ account: {} })
  assert.equal(readToast(), '钱包已连接')
  assert.equal(listeners.size, 0)

  // Pressing the button again replaces the earlier wait.
  await connectWallet(makeUi(), 'testnet')
  await connectWallet(makeUi(), 'testnet')
  assert.equal(listeners.size, 1)
  // The login page, shown after a logout, has its own wallet flow and drops this wait.
  cancelWalletWait()
  assert.equal(listeners.size, 0)
})

test("Telegram's back button closes the open wallet list and leaves the page alone", async (t) => {
  const { startTelegram, addBackHandler } = await import('../src/telegram.ts')
  t.after(() => { delete globalThis.document; delete globalThis.getComputedStyle })
  let goBack
  let isShown = false
  globalThis.window.Telegram = { WebApp: {
    platform: 'ios', isVersionAtLeast: (version) => version === '6.1',
    BackButton: { onClick: (handler) => { goBack = handler }, show: () => { isShown = true }, hide: () => { isShown = false } },
  } }
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })
  globalThis.document = { documentElement: {}, addEventListener() {}, createElement: () => ({}), head: { append: (script) => script.onload() } }
  await startTelegram(0)
  const leavePage = addBackHandler(() => calls.push('page back'))
  await connectWallet(makeUi(), 'testnet')
  setModal({ status: 'opened' })
  goBack()
  assert.equal(calls.at(-1), 'close')
  setModal({ status: 'closed', closeReason: 'action-cancelled' })
  goBack()
  assert.equal(calls.at(-1), 'page back')
  // The tab pages have no back button of their own: it shows only while the list is open.
  leavePage()
  assert.equal(isShown, false)
  await connectWallet(makeUi(), 'testnet')
  assert.equal(isShown, true)
  setModal({ status: 'closed', closeReason: 'wallet-selected' })
  assert.deepEqual([isShown, modals.size], [false, 0])
})

test('a rejection, a failure and a wrong network are explained on the page that asked', async () => {
  for (const [error, text] of [[new UserRejectsError(), '已取消连接钱包'], [new Error('synthetic'), '钱包连接失败，请重试']]) {
    await connectWallet(makeUi(), 'testnet')
    getListener().onError(error)
    assert.equal(readToast(), text)
    assert.deepEqual([calls.at(-1), listeners.size], ['close', 0])
  }
  assert.deepEqual(alerts, [])
  await connectWallet(makeUi(), 'testnet')
  getListener().onError(new WalletWrongNetworkError('synthetic', { cause: { expectedChainId: CHAIN.TESTNET, actualChainId: CHAIN.MAINNET } }))
  assert.match(alerts[0], /钱包当前在 TON 主网，本应用只支持 TON 测试网/)

  await connectWallet(makeUi({ openModal: async () => { throw new Error('synthetic') } }), 'testnet')
  assert.equal(readToast(), '无法打开钱包连接，请重试')
  assert.equal(listeners.size, 0)
})

test('a wallet on another network is disconnected first, and an invalid configuration opens nothing', async () => {
  await connectWallet(makeUi({ connected: true }), 'mainnet')
  assert.deepEqual(calls, ['disconnect', ['parameters', null], 'open'])
  calls = []
  await connectWallet(makeUi(), null)
  assert.deepEqual(calls, [])
  assert.match(alerts[0], /钱包网络配置缺失或无效/)
})
