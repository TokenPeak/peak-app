import assert from 'node:assert/strict'
import test from 'node:test'
import { orderIds, pageNames, roundPhases, routeName, screenFromHash, screenId, tabNames } from '../src/routes.ts'

test('all registered screens map to distinct hashes and back', () => {
  const screens = [
    ...tabNames.map(tab => ({ kind: 'tab', tab })),
    ...pageNames.map(kind => ({ kind })),
    ...orderIds.map(id => ({ kind: 'order', id })),
    ...roundPhases.map(phase => ({ kind: 'round', phase })),
    { kind: 'pair', code: 'BTC-USDT' },
  ]
  assert.equal(new Set(screens.map(screenId)).size, screens.length)
  for (const screen of screens) {
    const hash = '#/' + screenId(screen)
    assert.deepEqual(screenFromHash(hash), screen, hash)
    assert.deepEqual(screenFromHash(hash + '/extra'), { kind: 'tab', tab: 'market' }, hash)
  }
})

test('settings, profile, receipt and downward settlement keep their public URLs', () => {
  assert.deepEqual(screenFromHash('#/settings'), { kind: 'settings' })
  assert.deepEqual(screenFromHash('#me'), { kind: 'tab', tab: 'me' })
  assert.deepEqual(screenFromHash('#/order/receipt'), { kind: 'order', id: 'receipt' })
  assert.deepEqual(screenFromHash('#/round/settling-down'), { kind: 'round', phase: 'settling-down' })
})

test('unknown, incomplete and malformed hashes fall back to market', () => {
  for (const hash of [
    '', '#', '#/', '#/receipt', '#/other', '#/me/', '#/me?amount=10', '#/order', '#/order/',
    '#/order/unknown', '#/round', '#/round/unknown', '#/round/open/', '#/order%2Freceipt',
    '#/order/receipt/extra', '#/settings/extra', '#tgWebAppData=sample',
    '#/pair', '#/pair/', '#/pair/..', '#/pair/.', '#/pair/BTC%2FUSDT', '#/pair/BTC-USDT?limit=1', '#/pair/' + 'A'.repeat(33),
  ]) {
    assert.deepEqual(screenFromHash(hash), { kind: 'tab', tab: 'market' }, hash)
  }
})

test('monitoring route names never contain the pair code', () => {
  assert.equal(routeName({ kind: 'pair', code: 'BTC-USDT' }), 'pair')
  assert.equal(routeName({ kind: 'order', id: 'receipt' }), 'order/receipt')
})
