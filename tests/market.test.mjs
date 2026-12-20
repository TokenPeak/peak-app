import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { formatChange, formatPercent, formatPrice, getCandleWindow, getExtremes, getTrend, toBars } from '../src/market.ts'
import { loadCandles, loadPair, loadPairs } from '../src/marketApi.ts'

// Synthetic values only. Field names match the public responses observed on 2026-12-20.
const origin = 'https://api.example.invalid'
const originalFetch = globalThis.fetch
const requests = []
const signal = new AbortController().signal
const pair = {
  code: 'AAA-USDT', pair: 'AAA/USDT', baseSymbol: 'AAA', quoteSymbol: 'USDT', displayScale: 2,
  latestPrice: '1234.50', change: '-1.50', changePercent: '-0.1214', changeDirection: 'down',
  high24h: '1300.00', low24h: '1200.00', latestCandleAt: 1000,
}
const candle = (time, open = '2.0', high = '3.0', low = '1.0', close = '2.5') => ({ time, open, high, low, close, volume: '1' })
const window = { from: 941, to: 1000 }

function respond(data, { code = 0, status = 200 } = {}) {
  requests.length = 0
  globalThis.fetch = async (request) => {
    requests.push(request)
    return new Response(JSON.stringify({ code, data, message: 'synthetic' }), { status })
  }
}
afterEach(() => { globalThis.fetch = originalFetch })

test('market requests are anonymous GETs to the three documented paths', async () => {
  respond([pair])
  assert.equal((await loadPairs(origin, signal)).status, 'ready')
  assert.equal(requests[0].url, origin + '/api/market/pairs')
  respond(pair)
  assert.equal((await loadPair(origin, pair.code, signal)).data.price, '1234.50')
  assert.equal(requests[0].url, origin + '/api/market/pairs/AAA-USDT')
  respond({ code: pair.code, source: null, candles: [] })
  assert.deepEqual(await loadCandles(origin, pair.code, window, signal), { status: 'ready', data: [] })
  assert.equal(requests[0].url, origin + '/api/market/pairs/AAA-USDT/candles?limit=60&from=941&to=1000')
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].credentials, 'omit')
  assert.equal(requests[0].redirect, 'error')
  assert.deepEqual([...requests[0].headers], [])
})

test('no approved origin, unsafe codes and impossible windows send nothing', async () => {
  respond(pair)
  assert.equal((await loadPairs(null, signal)).status, 'unconfigured')
  for (const code of ['..', 'A/B', 'A?x=1', '']) assert.equal((await loadPair(origin, code, signal)).status, 'notFound')
  for (const bad of [{ from: 1, to: 3601 }, { from: 5, to: 4 }, { from: 0, to: 5 }, { from: NaN, to: 5 }]) {
    assert.equal((await loadCandles(origin, pair.code, bad, signal)).status, 'error')
  }
  assert.equal(requests.length, 0)
})

test('prices without collected data stay null and are shown as unknown, never as zero', async () => {
  const missing = { ...pair, latestPrice: null, change: null, changePercent: null, high24h: null, low24h: null, latestCandleAt: null }
  respond([missing])
  const { data: [parsed] } = await loadPairs(origin, signal)
  assert.equal(parsed.price, null)
  assert.equal(parsed.updatedAt, null)
  for (const format of [formatPrice, formatChange, formatPercent]) assert.equal(format(null), '未知')
  assert.equal(getTrend(null), 'unknown')
})

test('malformed quotes fail as a whole', async () => {
  for (const change of [
    { latestPrice: undefined }, { latestPrice: 1234.5 }, { latestPrice: '-1' }, { latestPrice: '1e5' },
    { change: 'NaN' }, { latestCandleAt: '1000' }, { code: '../me' }, { baseSymbol: '' },
  ]) {
    respond([pair, { ...pair, code: 'BBB-USDT', ...change }])
    assert.equal((await loadPairs(origin, signal)).status, 'error', JSON.stringify(change))
  }
  respond([pair, pair])
  assert.equal((await loadPairs(origin, signal)).status, 'error')
  respond({ ...pair, code: 'BBB-USDT' })
  assert.equal((await loadPair(origin, pair.code, signal)).status, 'error')
})

test('candles must belong to the pair, stay in the window and ascend', async () => {
  respond({ code: pair.code, candles: [candle(941), candle(1000)] })
  assert.equal((await loadCandles(origin, pair.code, window, signal)).data.length, 2)
  for (const data of [
    { code: 'BBB-USDT', candles: [candle(950)] },
    { code: pair.code, candles: [candle(940)] },
    { code: pair.code, candles: [candle(1001)] },
    { code: pair.code, candles: [candle(950), candle(950)] },
    { code: pair.code, candles: [candle(960), candle(950)] },
    { code: pair.code, candles: [candle(950, 2)] },
    { code: pair.code }, null,
  ]) {
    respond(data)
    assert.equal((await loadCandles(origin, pair.code, window, signal)).status, 'error', JSON.stringify(data))
  }
})

test('missing pairs, business, HTTP, network and cancelled requests are distinct from empty data', async () => {
  respond(null, { code: 40401 })
  assert.equal((await loadPair(origin, pair.code, signal)).status, 'notFound')
  for (const failure of [{ code: 40002 }, { code: 500 }, { status: 500 }, { status: 401 }]) {
    respond([pair], failure)
    assert.equal((await loadPairs(origin, signal)).status, 'error')
  }
  globalThis.fetch = async () => { throw new TypeError('offline') }
  assert.equal((await loadPairs(origin, signal)).status, 'error')
  respond([pair])
  assert.equal((await loadPairs(origin, AbortSignal.abort())).status, 'error')
})

test('formatting keeps server digits and derives direction from the signed change', () => {
  assert.equal(formatPrice('1234567.8900'), '1,234,567.8900')
  assert.equal(formatPrice('999'), '999')
  assert.equal(formatChange('1234.5'), '+1,234.5')
  assert.equal(formatChange('-1234.5'), '-1,234.5')
  assert.equal(formatPercent('-1.2751'), '1.28%')
  assert.deepEqual(['0.40', '-0.40', '0.00', '-0.00'].map(getTrend), ['up', 'down', 'flat', 'flat'])
})

test('bars merge seconds, leave gaps without trades and cover both window edges', () => {
  const range = getCandleWindow(1000, 300)
  assert.deepEqual(range, { from: 701, to: 1000 })
  const candles = [candle(701, '2', '3', '1', '2'), candle(705, '2', '9', '2', '4'), candle(706), candle(1000, '5', '6', '0.5', '6')]
  const bars = toBars(candles, range)
  assert.deepEqual(bars.map((bar) => bar.index), [0, 1, 59])
  assert.deepEqual(bars[0], { index: 0, open: 2, close: 4, high: 9, low: 1 })
  assert.deepEqual(getExtremes(candles), { high: '9', low: '0.5' })
})
