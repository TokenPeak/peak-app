import assert from 'node:assert/strict'
import test from 'node:test'
import { CHAIN } from '@tonconnect/ui-react'
import {
  getNetworkNotice,
  getWalletNetworkState,
  networkFromChain,
  parseNetwork,
  targetNetwork,
  toChain,
} from '../src/network.ts'
import { getVercelNetworkError } from '../vite.config.ts'

test('VITE_TON_NETWORK accepts only mainnet or testnet', () => {
  assert.equal(parseNetwork('mainnet'), 'mainnet')
  assert.equal(parseNetwork('testnet'), 'testnet')
  assert.equal(parseNetwork(' testnet\n'), 'testnet')
  for (const value of ['', ' ', 'Mainnet', 'TESTNET', 'main', 'test', '-239', '-3', 'mainnet,testnet', undefined, null, 0, true]) {
    assert.equal(parseNetwork(value), null, String(value))
  }
})

test('a missing configuration has no target network', () => {
  // Node has no import.meta.env, which is the same as an unset variable.
  assert.equal(targetNetwork, null)
})

test('wallet chain IDs are recognized only by exact TonConnect values', () => {
  assert.equal(networkFromChain(CHAIN.MAINNET), 'mainnet')
  assert.equal(networkFromChain(CHAIN.TESTNET), 'testnet')
  for (const chain of ['-239 ', ' -3', '239', -239, -3, '', '0', '-1', 'mainnet', undefined, null, {}]) {
    assert.equal(networkFromChain(chain), 'unknown', String(chain))
  }
  assert.equal(toChain('mainnet'), CHAIN.MAINNET)
  assert.equal(toChain('testnet'), CHAIN.TESTNET)
})

test('notices disable invalid configuration and ask the user to switch in the wallet', () => {
  assert.equal(getNetworkNotice({ status: 'disconnected', target: 'mainnet' }), null)
  assert.equal(getNetworkNotice({ status: 'connected', target: 'testnet', address: 'sample' }), null)
  assert.match(getNetworkNotice({ status: 'invalid-config' }), /配置缺失或无效，暂不能连接钱包/)

  const wrong = getNetworkNotice({ status: 'mismatch', target: 'mainnet', actual: 'testnet', isConnected: false })
  assert.match(wrong, /钱包当前在 TON 测试网，本应用只支持 TON 主网。请在钱包中切换到主网后重新连接。$/)

  const unknown = getNetworkNotice({ status: 'mismatch', target: 'testnet', actual: 'unknown', isConnected: false })
  assert.match(unknown, /^无法识别钱包所在网络，本应用只支持 TON 测试网/)
  assert.match(unknown, /请换用支持测试网的钱包/)

  const connected = getNetworkNotice({ status: 'mismatch', target: 'mainnet', actual: 'unknown', isConnected: true })
  assert.match(connected, /请先断开钱包/)
})

test('Vercel builds must target mainnet in Production and testnet elsewhere', () => {
  assert.equal(getVercelNetworkError('production', 'mainnet'), null)
  assert.equal(getVercelNetworkError('preview', 'testnet'), null)
  assert.equal(getVercelNetworkError('development', ' testnet '), null)

  assert.match(getVercelNetworkError('production', 'testnet'), /VITE_TON_NETWORK=testnet .*VERCEL_ENV=production; only mainnet/)
  assert.match(getVercelNetworkError('production', ' testnet\n'), /only mainnet/)
  assert.match(getVercelNetworkError('preview', 'mainnet'), /VITE_TON_NETWORK=mainnet .*VERCEL_ENV=preview; only testnet/)
  assert.match(getVercelNetworkError('development', 'mainnet'), /only testnet/)

  // Missing or invalid values do not fail the build: the app disables wallet connection instead.
  for (const vercelEnv of ['production', 'preview', 'development']) {
    for (const value of [undefined, '', ' ', 'Mainnet', 'TESTNET', 'main', '-239']) {
      assert.equal(getVercelNetworkError(vercelEnv, value), null, `${vercelEnv} ${value}`)
      assert.equal(parseNetwork(value), null, String(value))
    }
  }

  // Outside Vercel (local builds, CI) the deployment environment is unknown, so nothing is checked.
  for (const value of ['mainnet', 'testnet']) {
    assert.equal(getVercelNetworkError(undefined, value), null)
    assert.equal(getVercelNetworkError('', value), null)
  }
})

test('page state hides the address of a wallet on the wrong or an unknown network', () => {
  const address = 'sample-address'
  const onTestnet = { chain: CHAIN.TESTNET, address }
  const onMainnet = { chain: CHAIN.MAINNET, address }

  // Missing or invalid configuration: never connectable, even with a wallet or a rejection.
  for (const [wallet, rejected] of [[null, null], [onTestnet, null], [onMainnet, null], [null, 'mainnet']]) {
    assert.deepEqual(getWalletNetworkState(null, wallet, rejected), { status: 'invalid-config' })
  }

  assert.deepEqual(getWalletNetworkState('testnet', null, null), { status: 'disconnected', target: 'testnet' })
  assert.deepEqual(getWalletNetworkState('testnet', onTestnet, null), { status: 'connected', target: 'testnet', address })
  assert.deepEqual(getWalletNetworkState('mainnet', onMainnet, 'testnet'), { status: 'connected', target: 'mainnet', address })

  // Rejected by TON Connect (wrong or unknown chain): no wallet, so the page offers to connect again.
  assert.deepEqual(getWalletNetworkState('testnet', null, 'mainnet'), {
    status: 'mismatch', target: 'testnet', actual: 'mainnet', isConnected: false,
  })
  assert.deepEqual(getWalletNetworkState('mainnet', null, 'unknown'), {
    status: 'mismatch', target: 'mainnet', actual: 'unknown', isConnected: false,
  })

  // A connected wallet whose chain does not match (the SDK should already have dropped it): no address.
  assert.deepEqual(getWalletNetworkState('mainnet', onTestnet, null), {
    status: 'mismatch', target: 'mainnet', actual: 'testnet', isConnected: true,
  })
  for (const chain of ['-1', '12345', '', undefined, -239]) {
    const state = getWalletNetworkState('mainnet', { chain, address }, null)
    assert.deepEqual(state, { status: 'mismatch', target: 'mainnet', actual: 'unknown', isConnected: true }, String(chain))
    assert.equal('address' in state, false)
  }
})
