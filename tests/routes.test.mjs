import assert from 'node:assert/strict'
import test from 'node:test'
import { isMemberScreen, orderIds, pageNames, roundPhases, screenFromHash, screenId, tabNames } from '../src/routes.ts'

test('all registered screens map to distinct hashes and back', () => {
  const screens = [
    ...tabNames.map(tab => ({ kind: 'tab', tab })),
    ...pageNames.map(kind => ({ kind })),
    ...orderIds.map(id => ({ kind: 'order', id })),
    ...roundPhases.map(phase => ({ kind: 'round', phase })),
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
  ]) {
    assert.deepEqual(screenFromHash(hash), { kind: 'tab', tab: 'market' }, hash)
  }
})

test('member account screens are gated while market and wallet pages stay public', () => {
  const memberScreens = [
    { kind: 'tab', tab: 'orders' },
    { kind: 'tab', tab: 'me' },
    { kind: 'settings' },
    { kind: 'draft' },
    { kind: 'order', id: 'accepted' },
  ]
  const publicScreens = [
    { kind: 'tab', tab: 'market' },
    { kind: 'tab', tab: 'explore' },
    { kind: 'connect' },
    { kind: 'rules' },
    { kind: 'pairs' },
    { kind: 'learn' },
    { kind: 'guide' },
    { kind: 'round', phase: 'open' },
  ]
  for (const screen of memberScreens) assert.equal(isMemberScreen(screen), true, screenId(screen))
  for (const screen of publicScreens) assert.equal(isMemberScreen(screen), false, screenId(screen))
})
