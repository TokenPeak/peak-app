import assert from 'node:assert/strict'
import test from 'node:test'
import { makeWalletFlow } from '../src/walletFlow.ts'

const payment = '0:' + '11'.repeat(32)
const target = '0:' + '22'.repeat(32)
const domain = 'app.example.invalid'

async function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_750_000_000_000 })
  const lifetime = new AbortController()
  const stats = { reads: 0, requests: 0, opens: 0, writes: 0, disconnects: 0 }
  let onWallet, onModal, params, view
  const api = {
    lifetime: lifetime.signal,
    config: { chain: '-3', domain, walletFields: ['pay', 'receive'], payloadField: 'nonce' },
    async wallets() { stats.reads++; return { payment, receiving: null } },
    async challenge() {
      stats.requests++
      return { payload: 'synthetic-' + stats.requests, issuedAt: Date.now(), expiresAt: Date.now() + 900_000 }
    },
    async bind(role, binding) {
      assert.equal(view.status, 'submitting')
      assert.equal(role, view.role)
      assert.ok(binding.address === target)
      stats.writes++
      return 'ok'
    },
    ...overrides,
  }
  const ui = {
    connector: {
      wallet: null,
      onStatusChange(listener) { onWallet = listener; return () => { onWallet = undefined } },
    },
    modalState: { status: 'closed' },
    onModalStateChange(listener) { onModal = listener; return () => { onModal = undefined } },
    setConnectRequestParameters(value) { params = value },
    async openModal() { stats.opens++; ui.modalState.status = 'opened' },
    closeModal() { ui.modalState.status = 'closed'; onModal?.({ status: 'closed', closeReason: 'action-cancelled' }) },
    async disconnect() { stats.disconnects++; ui.connector.wallet = null; onWallet(null) },
  }
  const flow = makeWalletFlow(api, ui, (next) => { view = next })
  t.after(flow.attach())
  await flow.refresh()
  function respond(fields = {}, changes = {}) {
    const proof = {
      domain: { value: domain, lengthBytes: domain.length },
      payload: 'synthetic-' + stats.requests, signature: btoa('z'.repeat(64)),
      timestamp: Math.floor(Date.now() / 1000), ...changes,
    }
    ui.connector.wallet = {
      account: { address: target, publicKey: '33'.repeat(32), chain: '-3', ...fields },
      connectItems: { tonProof: { name: 'ton_proof', proof } },
    }
    onWallet(ui.connector.wallet)
  }
  return { flow, ui, api, stats, respond, lifetime, view: () => view, params: () => params }
}

for (const role of ['payment', 'receiving']) {
  test(role + ' requires an explicit proof and a second confirmation, duplicates cannot submit twice', async (t) => {
    const { flow, view, respond, stats, params } = await setup(t)
    assert.ok(flow.start(role))
    await Promise.all([flow.connect(), flow.connect()])
    assert.equal(stats.opens, 1)
    assert.equal(stats.requests, 1)
    assert.ok(params().state === 'ready' && params().value.tonProof === 'synthetic-1')
    await flow.confirm()
    assert.equal(stats.writes, 0)
    respond()
    assert.equal(params(), null)
    assert.equal(view().status, 'confirm')
    assert.ok(view().address === target && !('proof' in view()))
    assert.equal(stats.writes, 0)
    await Promise.all([flow.confirm(), flow.confirm()])
    assert.equal(stats.writes, 1)
    assert.equal(view().status, 'saved')
    assert.equal(stats.disconnects, 0)
  })
}

test('changed wallet, network, proof, and receiving the payment account block submission', async (t) => {
  const { flow, ui, respond, view, stats } = await setup(t)
  for (const [fields, changes, expected] of [
    [{ chain: '-239' }, {}, 'wrongNetwork'], [{ address: payment }, {}, 'sameWallet'],
    [{}, { payload: 'unexpected' }, 'invalidProof'],
  ]) {
    flow.start('receiving')
    await flow.connect()
    respond(fields, changes)
    await flow.confirm()
    assert.equal(view().status, expected)
    flow.cancel()
    await flow.disconnect()
  }
  for (const change of [{ address: payment }, { publicKey: '44'.repeat(32) }, { chain: '-239' }]) {
    flow.start('payment')
    await flow.connect()
    respond()
    Object.assign(ui.connector.wallet.account, change)
    await flow.confirm()
    assert.notEqual(view().status, 'saved')
    flow.cancel()
    await flow.disconnect()
  }
  assert.equal(stats.writes, 0)
})

test('cancellation, modal dismissal, and one-time challenge reuse cannot submit a late proof', async (t) => {
  const { flow, ui, api, view, stats, params } = await setup(t)
  const gate = Promise.withResolvers()
  const challenge = await api.challenge()
  api.challenge = () => gate.promise
  flow.start('payment')
  const first = flow.connect()
  flow.cancel()
  gate.resolve(challenge)
  await first
  assert.equal(stats.opens, 0)
  flow.start('payment')
  await flow.connect()
  ui.closeModal()
  assert.equal(view().status, 'cancelled')
  assert.equal(params(), null)
  flow.cancel()
  flow.start('payment')
  await flow.connect()
  assert.equal(view().status, 'invalidProof')
  assert.equal(stats.opens, 1)
  assert.equal(stats.writes, 0)
})

test('expiration, including a suspended clock, removes confirmation and prevents a write', async (t) => {
  const { flow, respond, view, stats } = await setup(t)
  flow.start('payment')
  await flow.connect()
  t.mock.timers.tick(900_000)
  assert.equal(view().status, 'expiredProof')
  flow.cancel()
  flow.start('payment')
  await flow.connect()
  respond()
  t.mock.timers.setTime(Date.now() + 900_000)
  await flow.confirm()
  assert.equal(view().status, 'expiredProof')
  assert.equal(stats.writes, 0)
})

test('unknown results allow only an explicit read and never replay the write or proof', async (t) => {
  const { flow, api, stats, respond, view } = await setup(t)
  const gate = Promise.withResolvers()
  api.bind = () => { stats.writes++; return gate.promise }
  flow.start('receiving')
  await flow.connect()
  respond()
  const pending = flow.confirm()
  flow.cancel()
  await flow.refresh()
  assert.equal(view().status, 'submitting')
  gate.resolve('unknown')
  await pending
  assert.equal(view().status, 'unknown')
  flow.cancel()
  assert.equal(flow.start('payment'), false)
  await flow.confirm()
  await flow.refresh()
  assert.equal(view().status, 'unknown')
  api.wallets = async () => ({ payment, receiving: target })
  await flow.refresh()
  assert.equal(view().status, 'saved')
  assert.equal(stats.writes, 1)
  assert.equal(stats.requests, 1)
})

test('missing configuration, no payment wallet and aborted session prevent an unsafe bind', async (t) => {
  const { flow, api, stats, lifetime } = await setup(t, { wallets: async () => ({ payment: null, receiving: null }) })
  assert.equal(flow.start('receiving'), false)
  const disabled = makeWalletFlow({ ...api, config: { ...api.config, domain: null } }, {}, () => {})
  await disabled.refresh()
  assert.equal(disabled.start('payment'), false)
  assert.equal(makeWalletFlow(undefined, null, () => {}).initial.status, 'signedOut')
  flow.start('payment')
  lifetime.abort()
  await flow.connect()
  assert.equal(stats.opens, 0)
})
