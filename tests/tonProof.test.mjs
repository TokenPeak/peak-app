import assert from 'node:assert/strict'
import test from 'node:test'
import { getBinding, isRawAddress } from '../src/tonProof.ts'

const now = 1_750_000_000_750
const issuedAt = now - 5_000
const payment = '0:' + 'ab'.repeat(32)
const receiving = '0:' + 'cd'.repeat(32)
const domain = '登记.example.invalid'
const challenge = { payload: 'synthetic-nonce', issuedAt, expiresAt: issuedAt + 900_000 }
const expected = { chain: '-3', role: 'receiving', domain, wallets: { payment, receiving: null }, challenge }
const account = { address: receiving, chain: '-3', publicKey: 'ef'.repeat(32), walletStateInit: 'omit' }
const proof = {
  timestamp: Math.floor(issuedAt / 1000),
  domain: { value: domain, lengthBytes: new TextEncoder().encode(domain).length, extra: 'omit' },
  payload: challenge.payload,
  signature: btoa('x'.repeat(64)),
  extra: 'omit',
}

function makeWallet(accountFields = {}, proofFields = {}) {
  return {
    account: { ...account, ...accountFields },
    connectItems: { tonProof: { name: 'ton_proof', proof: { ...proof, ...proofFields } } },
  }
}

test('only canonical raw TON addresses can be compared', () => {
  for (const address of [payment, receiving.toUpperCase(), '-1:' + 'a'.repeat(64)]) {
    assert.ok(isRawAddress(address))
  }
  for (const address of [null, 1, 'UQ…', ' ' + payment, payment + '\n', payment.slice(1),
    '0' + payment, '-' + payment, '2147483648:' + 'a'.repeat(64), payment.slice(0, -1), payment + 'a',
    payment.slice(0, -1) + 'x']) {
    assert.ok(!isRawAddress(address))
  }
})

test('both roles produce only the documented request fields, preserving the signed values', () => {
  for (const [chain, role] of [['-239', 'payment'], ['-3', 'receiving']]) {
    const wallet = makeWallet({ chain })
    const result = getBinding(wallet, { ...expected, chain, role }, now)
    assert.equal(result.status, 'valid')
    const { binding } = result
    assert.deepEqual(Object.keys(binding).sort(), ['address', 'proof', 'publicKey'])
    assert.deepEqual(Object.keys(binding.proof).sort(), ['domain', 'payload', 'signature', 'timestamp'])
    assert.deepEqual(Object.keys(binding.proof.domain).sort(), ['lengthBytes', 'value'])
    assert.ok(binding.address === account.address && binding.publicKey === account.publicKey)
    assert.ok(binding.proof.timestamp === proof.timestamp && binding.proof.signature === proof.signature)
    assert.ok(binding.proof.payload === proof.payload && binding.proof.domain.value === domain)
    assert.equal(binding.proof.domain.lengthBytes, proof.domain.lengthBytes)
    wallet.connectItems.tonProof.proof.signature = 'changed'
    assert.ok(binding.proof.signature === proof.signature)
  }
})

test('reject wrong, absent or unsupported chains even if the requested chain also looks like a custom network', () => {
  for (const chain of ['-239', undefined, -3, 'unknown', '-3 ']) {
    assert.equal(getBinding(makeWallet({ chain }), expected, now).status, 'wrongNetwork')
  }
  assert.equal(getBinding(makeWallet({ chain: 'other' }), { ...expected, chain: 'other' }, now).status, 'wrongNetwork')
})

test('a receiving proof requires another wallet and a verified payment address', () => {
  const swap = { ...expected, role: 'payment', wallets: { payment, receiving } }
  assert.equal(getBinding(makeWallet(), swap, now).status, 'sameWallet')
  for (const address of [payment, payment.toUpperCase()]) {
    assert.equal(getBinding(makeWallet({ address }), expected, now).status, 'sameWallet')
  }
  for (const address of [null, 'invalid']) {
    const wallets = { payment: address, receiving: null }
    assert.equal(getBinding(makeWallet(), { ...expected, wallets }, now).status, 'invalidProof')
  }
})

test('missing or malformed responses, account data, error replies and proof fields never return a binding', () => {
  for (const wallet of [
    null, {}, { account }, { account, connectItems: {} },
    { account, connectItems: { tonProof: { name: 'ton_proof', proof, error: {} } } },
    { account, connectItems: { tonProof: { name: 'another', proof } } },
    makeWallet({ publicKey: undefined }), makeWallet({ publicKey: '0x' + account.publicKey }),
    makeWallet({ publicKey: 'g'.repeat(64) }), makeWallet({ address: 'invalid' }),
    makeWallet({}, { payload: 'other' }), makeWallet({}, { domain: null }),
    makeWallet({}, { domain: { ...proof.domain, value: 'untrusted.example' } }),
    makeWallet({}, { domain: { value: domain, lengthBytes: domain.length } }),
    makeWallet({}, { timestamp: 1.2 }), makeWallet({}, { timestamp: '1' }),
    makeWallet({}, { signature: btoa('x'.repeat(63)) }), makeWallet({}, { signature: '-'.repeat(86) + '==' }),
    makeWallet({}, { signature: 'A'.repeat(85) + 'B==' }),
  ]) {
    const result = getBinding(wallet, expected, now)
    assert.equal(result.status, 'invalidProof')
    assert.ok(!('binding' in result))
  }
})

test('the signing time must be within this challenge and the challenge must still be live', () => {
  for (const timestamp of [proof.timestamp - 1, Math.floor(now / 1000) + 1, now]) {
    assert.equal(getBinding(makeWallet({}, { timestamp }), expected, now).status, 'expiredProof')
  }
  assert.equal(getBinding(makeWallet(), expected, challenge.expiresAt - 1).status, 'valid')
  for (const time of [issuedAt - 1, challenge.expiresAt, challenge.expiresAt + 1]) {
    assert.equal(getBinding(makeWallet(), expected, time).status, 'expiredProof')
  }
})
