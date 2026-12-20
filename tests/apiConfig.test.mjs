import assert from 'node:assert/strict'
import test from 'node:test'
import { CHAIN } from '@tonconnect/ui-react'
import { apiConfig, marketOrigin, parseApiConfig, parseMarketOrigin } from '../src/api/apiConfig.ts'

const appOrigin = 'https://app.tokenpeak.online'
const env = {
  VITE_PEAK_ENV: 'test',
  VITE_APP_URL: appOrigin,
  VITE_TON_NETWORK: 'testnet',
  VITE_API_ORIGIN: 'https://api.tokenpeak.online',
}

function parse(overrides, pageOrigin = appOrigin) {
  return parseApiConfig({ ...env, ...overrides }, pageOrigin)
}

test('Node has no active configuration and confirmed test origins enable only the declared network', () => {
  assert.equal(apiConfig, null)
  assert.deepEqual(parse(), {
    appOrigin, origin: env.VITE_API_ORIGIN, network: 'testnet', chain: CHAIN.TESTNET,
    domain: null, expiryMs: null, profileFields: null, walletFields: null, payloadField: null,
  })
  for (const name of Object.keys(env)) {
    for (const value of ['', undefined, ' ', env[name] + ' ']) assert.equal(parse({ [name]: value }), null)
  }
})

test('reject cross-environment, ambiguous or unsafe origins and unverified production APIs', () => {
  for (const origin of ['http://app.tokenpeak.online', appOrigin + '.invalid', appOrigin + ':8443',
    'https://app.tokenpeak.io', appOrigin + '/', 'null']) {
    assert.equal(parse({}, origin), null)
    assert.equal(parse({ VITE_APP_URL: origin }, origin), null)
  }
  for (const origin of ['http://api.tokenpeak.online', env.VITE_API_ORIGIN + '.invalid', env.VITE_API_ORIGIN + '/',
    env.VITE_API_ORIGIN + '?q=x', env.VITE_API_ORIGIN + '#x', env.VITE_API_ORIGIN + '@example.invalid',
    'https://other.tokenpeak.online', 'https://example.invalid']) {
    assert.equal(parse({ VITE_API_ORIGIN: origin }), null)
  }
  assert.equal(parse({ VITE_PEAK_ENV: 'preview' }), null)
  assert.equal(parse({ VITE_TON_NETWORK: 'mainnet' }), null)
  for (const origin of [undefined, '', env.VITE_API_ORIGIN, 'https://example.invalid']) {
    assert.equal(parse({
      VITE_PEAK_ENV: 'production', VITE_APP_URL: 'https://app.tokenpeak.io',
      VITE_TON_NETWORK: 'mainnet', VITE_API_ORIGIN: origin,
    }, 'https://app.tokenpeak.io'), null)
  }
})

test('expiry interpretation must be explicit and preserve safe integer precision', () => {
  assert.equal(parse({ VITE_PEAK_EXPIRY_FORMAT: 'auto' }).expiryMs, null)
  const seconds = parse({ VITE_PEAK_EXPIRY_FORMAT: 'unix-seconds' }).expiryMs
  const milliseconds = parse({ VITE_PEAK_EXPIRY_FORMAT: 'unix-milliseconds' }).expiryMs
  assert.equal(seconds(123), 123_000)
  assert.equal(milliseconds(123), 123)
  assert.equal(seconds(Number.MAX_SAFE_INTEGER), null)
  for (const value of [null, undefined, '', '123', false, 0, -1, 1.1, NaN, Infinity, 2 ** 53]) {
    assert.equal(seconds(value), null)
    assert.equal(milliseconds(value), null)
  }
})

test('field mappings are explicit pairs of distinct safe top-level keys', () => {
  const config = parse({ VITE_PEAK_PROFILE_FIELDS: 'subject,display', VITE_PEAK_WALLET_FIELDS: 'first,second' })
  assert.deepEqual(config.profileFields, ['subject', 'display'])
  assert.deepEqual(config.walletFields, ['first', 'second'])
  for (const value of [null, {}, 'x,x', 'x,', 'x', 'x, y', 'x,y,z', '$,y', 'x.y,z',
    'constructor,y', '__proto__,y', 'name,prototype', 'x,toString', 'x,Token', 'x,init_data', 'x,signature']) {
    assert.equal(parse({ VITE_PEAK_PROFILE_FIELDS: value }).profileFields, null)
    assert.equal(parse({ VITE_PEAK_WALLET_FIELDS: value }).walletFields, null)
  }
})

test('signing requires the exact configured host, a payload shape and a separate public-challenge decision', () => {
  for (const value of [undefined, 'tokenpeak.online', '*.tokenpeak.online', appOrigin,
    'app.tokenpeak.io', 'app.tokenpeak.online:443', 'app.tokenpeak.online.invalid']) {
    assert.equal(parse({ VITE_TON_PROOF_DOMAIN: value }).domain, null)
  }
  const host = 'app.tokenpeak.online'
  assert.equal(parse({ VITE_TON_PROOF_DOMAIN: host }).domain, host)
  for (const field of ['$', 'challenge']) {
    const payload = { VITE_PEAK_PAYLOAD_FIELD: field }
    for (const flag of [undefined, 'false', '1', 'TRUE']) {
      assert.equal(parse({ ...payload, VITE_TON_PUBLIC_CHALLENGE: flag }).payloadField, null)
    }
    assert.equal(parse({ ...payload, VITE_TON_PUBLIC_CHALLENGE: 'true' }).payloadField, field)
  }
  for (const value of [undefined, '', 'token', 'authorization', 'initData', 'a.b', '__proto__']) {
    assert.equal(parse({ VITE_PEAK_PAYLOAD_FIELD: value, VITE_TON_PUBLIC_CHALLENGE: 'true' }).payloadField, null)
  }
})

test('public quotes need only an approved origin and never cross a known app environment', () => {
  assert.equal(marketOrigin, null)
  const origin = env.VITE_API_ORIGIN
  for (const page of [appOrigin, 'http://localhost:5173']) assert.equal(parseMarketOrigin(origin, page), origin)
  assert.equal(parseMarketOrigin(origin, 'https://app.tokenpeak.io'), null)
  for (const value of [undefined, '', 'http://api.tokenpeak.online', origin + '/', origin + '.invalid', 'https://example.invalid']) {
    assert.equal(parseMarketOrigin(value, 'http://localhost:5173'), null)
  }
})
