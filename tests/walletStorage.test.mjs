import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { CHAIN, TonConnect } from '@tonconnect/ui-react'
import { dropWallet, walletStorage } from '../src/walletStorage.ts'

// The installed TON Connect SDK with a synthetic wallet session. No request leaves the test.
const connectionKey = 'ton-connect-storage_bridge-connection'
const bridgeUrl = 'https://bridge.example.invalid/bridge'
const address = '0:' + 'a'.repeat(64)
const { fetch: originalFetch, setTimeout: startTimer } = globalThis
let entries, requests

class SyntheticEventSource {
  constructor(url) {
    requests.push(String(url))
    this.readyState = 1
    setImmediate(() => this.onopen?.({}))
  }
  close() { this.readyState = 2 }
}

beforeEach((t) => {
  // The SDK reports the empty wallet list and the rejected wallet; the build removes these calls.
  for (const name of ['debug', 'error', 'warn', 'log']) t.mock.method(console, name, () => {})
  // The SDK's 12-second deadlines must not keep the finished test running.
  t.mock.method(globalThis, 'setTimeout', (...options) => startTimer(...options).unref())
  entries = new Map()
  requests = []
  // Like a browser's: the keys are own properties.
  globalThis.localStorage = new Proxy({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, String(value)) },
    removeItem: (key) => { entries.delete(key) },
  }, { ownKeys: () => [...entries.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) })
  globalThis.EventSource = SyntheticEventSource
  globalThis.fetch = async (url) => {
    requests.push(String(url))
    return Response.json([])
  }
})
afterEach(() => {
  globalThis.fetch = originalFetch
  delete globalThis.localStorage
  delete globalThis.EventSource
})

const eventDispatcher = { async dispatchEvent() {}, async addEventListener() { return () => {} } }
const open = () => new TonConnect({
  manifestUrl: 'https://app.example.invalid/tonconnect-manifest.json', analytics: { mode: 'off' }, eventDispatcher, storage: walletStorage,
})
const asUi = (connector) => ({ connector, disconnect: () => connector.disconnect() })

function saveConnection(chain = CHAIN.TESTNET) {
  entries.set(connectionKey, JSON.stringify({
    type: 'http', lastWalletEventId: 1, nextRpcRequestId: 0,
    connectEvent: { event: 'connect', id: 1, payload: {
      items: [{ name: 'ton_addr', address, network: chain, publicKey: 'b'.repeat(64), walletStateInit: '' }],
      device: { platform: 'iphone', appName: 'synthetic', appVersion: '1', maxProtocolVersion: 2, features: [] },
    } },
    session: { sessionKeyPair: { publicKey: 'c'.repeat(64), secretKey: 'd'.repeat(64) }, walletPublicKey: 'e'.repeat(64), bridgeUrl },
  }))
}

test('a new page restores the saved wallet, and a logout forgets it at once', async () => {
  saveConnection()
  const page = open()
  page.setConnectionNetwork(CHAIN.TESTNET)
  await page.restoreConnection()
  assert.equal(page.wallet?.account.address, address)
  assert.ok(entries.has(connectionKey), 'another reload restores it again')

  entries.set('peak.theme', 'dark')
  const leaving = dropWallet(asUi(page))
  assert.deepEqual([...entries.keys()], ['peak.theme'], 'cleared without waiting for the wallet')
  assert.equal(page.connected, false)
  await leaving
  assert.ok(requests.some((url) => url.includes('/message')), 'the wallet is told')

  const next = open()
  await next.restoreConnection()
  assert.equal(next.connected, false)
})

test('a logout during the restore keeps the wallet away', async () => {
  saveConnection()
  const page = open()
  const restoring = page.restoreConnection()
  await dropWallet(asUi(page))
  await restoring
  assert.equal(page.connected, false)
  assert.equal(entries.size, 0)
})

test('a saved wallet on the other network is rejected and forgotten', async (t) => {
  saveConnection(CHAIN.MAINNET)
  const page = open()
  const errors = []
  page.onStatusChange(() => {}, (error) => errors.push(error.name ?? error))
  page.setConnectionNetwork(CHAIN.TESTNET)
  // Without a signal the SDK would try the forgotten connection again until the next wallet connects.
  const stop = new AbortController()
  t.after(() => stop.abort())
  page.restoreConnection({ signal: stop.signal }).catch(() => {})
  await new Promise((resolve) => startTimer(resolve, 100))
  assert.equal(page.connected, false)
  assert.equal(errors.length, 1)
  assert.equal(entries.has(connectionKey), false)
})

test('a browser without storage keeps the connection for the open page', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: null })
  await walletStorage.setItem(connectionKey, 'synthetic')
  assert.equal(await walletStorage.getItem(connectionKey), 'synthetic')
  await dropWallet(asUi({ wallet: null }))
  assert.equal(await walletStorage.getItem(connectionKey), null)
})
