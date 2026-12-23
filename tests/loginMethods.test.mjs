import assert from 'node:assert/strict'
import test from 'node:test'
import { getLoginMethodOrder, isWalletBrowser, shouldShowWelcome } from '../src/loginMethods.ts'

test('Telegram and wallet browsers put their login method first', () => {
  assert.deepEqual(
    getLoginMethodOrder({ isTelegram: true, inWalletBrowser: false }),
    ['telegram', 'ton', 'email'],
  )
  assert.deepEqual(
    getLoginMethodOrder({ isTelegram: false, inWalletBrowser: true }),
    ['ton', 'telegram', 'email'],
  )
  assert.deepEqual(
    getLoginMethodOrder({ isTelegram: false, inWalletBrowser: false }),
    ['ton', 'telegram', 'email'],
  )
})

test('wallet browser detection reads the injected tonconnect bridge', () => {
  delete globalThis.window
  assert.equal(isWalletBrowser(), false)
  try {
    globalThis.window = { TonConnectWallet: { tonconnect: { isWalletBrowser: true } } }
    assert.equal(isWalletBrowser(), true)
    globalThis.window = { TonConnectWallet: { tonconnect: { isWalletBrowser: false } } }
    assert.equal(isWalletBrowser(), false)
  } finally {
    delete globalThis.window
  }
})

test('guests see the welcome page until they start browsing and on member pages', () => {
  assert.equal(shouldShowWelcome(false, false, false), true)
  assert.equal(shouldShowWelcome(false, false, true), true)
  assert.equal(shouldShowWelcome(false, true, false), false)
  assert.equal(shouldShowWelcome(false, true, true), true)
  assert.equal(shouldShowWelcome(true, false, true), false)
  assert.equal(shouldShowWelcome(true, true, false), false)
})
