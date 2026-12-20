import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCents, isAmountDraft, toCents } from '../src/amount.ts'

test('unfinished USDT input can be edited but cannot be submitted', () => {
  for (const input of ['', '.', '.5', '.50']) {
    assert.equal(isAmountDraft(input), true, input)
    assert.equal(toCents(input), null, input)
  }
})

test('USDT input rejects signs, whitespace, exponents and excess digits', () => {
  for (const input of ['-1', '+1', ' 1', '1 ', '1e3', '1,000', '1..2', '1.001', '10000000']) {
    assert.equal(isAmountDraft(input), false, input)
    assert.equal(toCents(input), null, input)
  }
})

test('valid USDT values round-trip through exact integer cents and two decimal places', () => {
  for (const [input, cents, formatted] of [
    ['0', 0n, '0.00'],
    ['0.01', 1n, '0.01'],
    ['001.2', 120n, '1.20'],
    ['100.', 10000n, '100.00'],
    ['320.00', 32000n, '320.00'],
    ['320.01', 32001n, '320.01'],
    ['9999999.99', 999999999n, '9999999.99'],
  ]) {
    assert.equal(isAmountDraft(input), true, input)
    assert.equal(toCents(input), cents, input)
    assert.equal(formatCents(cents), formatted, input)
    assert.equal(toCents(formatted), cents, input)
  }
})
