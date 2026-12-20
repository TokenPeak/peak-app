import assert from 'node:assert/strict'
import test from 'node:test'
import { routeOnly } from '../src/monitoring.ts'

const origin = 'https://peak.example'

test('monitoring preserves only the event type, origin, app path and a known route', () => {
  for (const type of ['pageview', 'vital']) {
    const event = {
      type,
      url: origin + '/?tgWebAppData=sample&amount=10#/order/receipt',
      route: '/unexpected-input',
    }
    assert.deepEqual(routeOnly(event), { type, url: origin + '/#/order/receipt' })
  }
})

test('Telegram launch data, query strings and arbitrary hash segments are discarded', () => {
  for (const suffix of [
    '?tgWebAppStartParam=sample', '#tgWebAppData=sample', '#/me?address=sample',
    '#/settings/extra', '#/order/receipt/extra', '#/round/open&amount=10',
    '#/order/unknown', '#/me%3Famount%3D10', '#/me#tgWebAppData=sample',
  ]) {
    const url = origin + '/index.html'
    assert.deepEqual(routeOnly({ type: 'pageview', url: url + suffix }), { type: 'pageview', url }, suffix)
  }
})

test('a pair page is reported without its code', () => {
  assert.deepEqual(routeOnly({ type: 'pageview', url: origin + '/#/pair/any-typed-text' }),
    { type: 'pageview', url: origin + '/#/pair' })
})

test('invalid URLs, unexpected paths and custom events are dropped', () => {
  for (const url of ['invalid', 'data:,sample', origin + '/untrusted/amount/10']) {
    assert.equal(routeOnly({ type: 'pageview', url }), null)
  }
  assert.equal(routeOnly({ type: 'event', url: origin }), null)
})
