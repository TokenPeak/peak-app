import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { getPriceAt, isSettled, makeFrame, stepFrame } from '../src/chartMotion.ts'
import {
  candlePeriods, chartRanges, formatDelta, formatPercent, formatPrice, formatTick, formatUsd, getChartTarget, getDefaultRange, getLineCandles, getRangeStart,
  getTrend, getWalletWorth, groupCandles, holdPrices, sortPairs, sumTrades,
} from '../src/market.ts'
import { translate } from '../src/language.ts'
import { makeMarketStore } from '../src/marketStore.ts'
import { makeRoundFeed } from '../src/roundFeed.ts'
import { getServiceTime, loadCandles, loadPair, loadPairs, loadTrades } from '../src/api/marketApi.ts'
import { loadWalletBalances } from '../src/api/walletApi.ts'

// Synthetic values only. Field names match the schemas published at /v3/api-docs on 2026-12-24.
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
afterEach(() => { globalThis.fetch = originalFetch; mock.timers.reset() })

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
  // A longer window is one request for its newest candles.
  await loadCandles(origin, pair.code, { from: 1, to: 100_000 }, signal)
  await loadCandles(origin, pair.code, { from: 1, to: 1000, limit: 1 }, signal)
  assert.deepEqual(requests.slice(1).map(({ url }) => new URL(url).search), ['?limit=3600&from=1&to=100000', '?limit=1&from=1&to=1000'])
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].credentials, 'omit')
  assert.equal(requests[0].redirect, 'error')
  assert.deepEqual([...requests[0].headers], [])
})

test('no approved origin, unsafe codes and impossible windows send nothing', async () => {
  respond(pair)
  assert.equal((await loadPairs(null, signal)).status, 'unconfigured')
  for (const code of ['..', 'A/B', 'A?x=1', '']) assert.equal((await loadPair(origin, code, signal)).status, 'notFound')
  for (const bad of [{ from: 5, to: 4 }, { from: 0, to: 5 }, { from: NaN, to: 5 }, { from: 1, to: 5, limit: 0 }, { from: 1, to: 5, limit: NaN }]) {
    assert.equal((await loadCandles(origin, pair.code, bad, signal)).status, 'error')
  }
  assert.equal(requests.length, 0)
})

test('prices without collected data stay null and are shown as --, never as zero', async () => {
  const missing = { ...pair, latestPrice: null, change: null, changePercent: null, high24h: null, low24h: null }
  // The contract uses 0 for a pair without quotes; it must not hide the other pairs.
  for (const latestCandleAt of [0, null]) {
    respond([{ ...missing, latestCandleAt }, { ...pair, code: 'BBB-USDT' }])
    const { data: [parsed, other] } = await loadPairs(origin, signal)
    assert.equal(parsed.price, null)
    assert.equal(parsed.updatedAt, null)
    assert.equal(other.updatedAt, 1000)
  }
  for (const format of [formatPrice, formatUsd, formatDelta, formatPercent]) assert.equal(format(null), '--')
  assert.equal(getTrend(null), 'unknown')
})

test('malformed quotes fail as a whole', async () => {
  for (const change of [
    { latestPrice: undefined }, { latestPrice: 1234.5 }, { latestPrice: '-1' }, { latestPrice: '1e5' },
    { change: 'NaN' }, { latestCandleAt: '1000' }, { latestCandleAt: -1 }, { latestCandleAt: undefined }, { code: '../me' }, { baseSymbol: '' },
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

test('the service clock is the newest candle of any pair, so a quiet pair still moves on', async () => {
  respond([{ ...pair, latestCandleAt: 400 }, { ...pair, code: 'BBB-USDT', latestCandleAt: 1000 }, { ...pair, code: 'CCC-USDT', latestCandleAt: 0 }])
  const { data } = await loadPairs(origin, signal)
  assert.deepEqual([data[0].updatedAt, data[2].updatedAt, getServiceTime(data)], [400, null, 1000])
  assert.equal(getServiceTime([]), 0)
  // More candles than asked for are not trusted.
  respond({ code: pair.code, candles: [candle(941), candle(942)] })
  assert.equal((await loadCandles(origin, pair.code, { ...window, limit: 1 }, signal)).status, 'error')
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
  assert.equal(formatUsd('1234.50'), '$1,234.50')
  assert.deepEqual(['1234.5', '-1234.5', '0.00'].map(formatDelta), ['+$1,234.5', '-$1,234.5', '$0.00'])
  assert.equal(formatPercent('-1.2751'), '1.28%')
  assert.deepEqual(['0.40', '-0.40', '0.00', '-0.00'].map(getTrend), ['up', 'down', 'flat', 'flat'])
})

const flat = (time, close) => candle(time, close, close, close, close)

test('chart labels match the grid lines and the axis covers only the closes inside the window', () => {
  const series = [['46370.00', '46391.00', '46377.00'], ['450.09', '450.14'], ['0.0000123', '0.0000129'], ['5.00'], ['0.00'], ['99.99', '100.01']]
  for (const closes of series) {
    const candles = [flat(800, '99999999'), ...closes.map((close, index) => flat(1000 + index * 10, close))]
    const { to, span, middle, height, yTicks } = getChartTarget(candles, 60)
    assert.deepEqual([to - span, to], [to - 59, candles.at(-1).time])
    assert.equal(new Set(yTicks.map(({ label }) => label)).size, 5)
    yTicks.forEach(({ label, value }, line) => {
      assert.equal(Number(label.replace(/[$,]/g, '')), value)
      assert.ok(Math.abs(middle + height / 2 - line * height / 4 - value) < height * 1e-6, closes.join())
    })
    for (const close of closes) assert.ok(Math.abs(Number(close) - middle) <= height / 2 * (1 + 1e-9), closes.join())
  }
})

test('the target price is centered in the price line and only kept inside the axis of candles', () => {
  const candles = [flat(1000, '100'), flat(1001, '104')]
  const line = getChartTarget(candles, 60, 120)
  const wicks = getChartTarget(candles, 60, 120, true)
  for (const { middle, height } of [line, wicks]) {
    for (const price of [100, 104, 120]) assert.ok(Math.abs(price - middle) <= height / 2)
  }
  assert.ok(wicks.height < line.height)
})

test('the scale around the centered target follows the distance of the price, in steps and down to a smallest range', () => {
  const getHeight = (...closes) => getChartTarget(closes.map((close, index) => flat(1000 + index, String(close))), 60, 50_000).height
  for (const closes of [[49_950, 49_975], [50_010, 49_990], [50_300, 50_010], [51_000]]) {
    const { middle, height, yTicks } = getChartTarget(closes.map((close, index) => flat(1000 + index, String(close))), 60, 50_000)
    assert.equal(middle, 50_000)
    const share = Math.max(...closes.map((close) => Math.abs(close - middle))) / (height / 2)
    // The farthest price uses the space up to a margin of 8%, or one step of 1.25 less.
    assert.ok(share <= 0.84 + 1e-9 && (share > 0.84 / 1.25 - 1e-9 || height <= 30 + 1e-9), closes.join())
    // The tag marks the target line; the other four grid lines have a price within a tenth of a step.
    assert.deepEqual(yTicks.map(({ value }) => Math.round((value - middle) / height * 4)), [2, 1, -1, -2])
    for (const { label, value } of yTicks) assert.ok(Math.abs(Number(label.replace(/[$,]/g, '')) - value) <= height / 40, label)
  }
  assert.ok(getHeight(50_050) > getHeight(50_025) && getHeight(50_025) > getHeight(50_013))
  assert.equal(getHeight(50_050), getHeight(50_055), 'small changes keep the scale')
  // 0.06% of the target at least: a pair that hardly moves stays calm.
  for (const close of [50_000, 50_001, 50_012]) assert.ok(Math.abs(getHeight(close) - 30) < 1e-9)

  // A finer step needs 15% to spare, so a price near its limit (48.07) does not switch the scale back and forth.
  const follow = (away, held) => getChartTarget([flat(1000, String(50_000 + away))], 60, 50_000, false, 1, held).height
  const [fine, coarse] = [getHeight(50_047), getHeight(50_049)]
  assert.ok(Math.abs(coarse / fine - 1.25) < 1e-9)
  let height = coarse
  for (const away of [47, 49, 45, 48.5, 42]) assert.equal(height = follow(away, height), coarse, `${away}`)
  assert.equal(height = follow(40, height), fine)
  for (const away of [47, 42, 48]) assert.equal(height = follow(away, height), fine, `${away}`)
  assert.equal(follow(49, height), coarse)
  assert.equal(follow(1, 5000), getHeight(50_001), 'an old scale never holds back more than one step')
})

test('up to one hour every candle is drawn; longer lines keep real candles and their extremes', () => {
  const candles = Array.from({ length: 14_400 }, (_, index) => flat(1_000_000 + index, String(1000 + (index * 7919) % 997)))
  assert.deepEqual(getLineCandles(candles, 3600).slice(-3600), candles.slice(-3600))
  const line = getLineCandles(candles, 14_400)
  assert.ok(line.length <= 4 * 721 && line.every((item) => candles.includes(item)))
  assert.deepEqual([line[0], line.at(-1)], [candles[0], candles.at(-1)])
  const closes = (items) => items.map(({ close }) => Number(close))
  assert.equal(Math.max(...closes(line)), Math.max(...closes(candles)))
  assert.equal(Math.min(...closes(line)), Math.min(...closes(candles)))
})

test('animation moves without jumps at any frame rate and stops exactly on the service data', () => {
  const before = getChartTarget([flat(1000, '100'), flat(1001, '101'), flat(1002, '103')], 60)
  const targets = {
    'next seconds': getChartTarget([...before.candles, flat(1003, '99'), flat(1006, '140')], 60),
    'same second corrected': getChartTarget([...before.candles.slice(0, 2), flat(1002, '120')], 60),
    'longer range': getChartTarget([flat(500, '80'), ...before.candles], 900),
  }
  const getDot = (frame, { candles }) => getPriceAt(candles, frame.to.value, frame.shift)
  for (const [name, target] of Object.entries(targets)) {
    const halves = [1 / 120, 1 / 30].map((seconds) => {
      let [frame, half] = [makeFrame(before), null]
      let dot = getDot(frame, before)
      for (let time = seconds; !isSettled(frame, target); time += seconds) {
        assert.ok(time < 5, name + ' never settled')
        const next = stepFrame(frame, target, seconds)
        // The largest price move here is 41, so a jump would exceed this in a single frame.
        assert.ok(Math.abs(getDot(next, target) - dot) < 41 * 10 * seconds, name + ' price jump')
        assert.ok(Math.abs(next.span.value - frame.span.value) < 3 * seconds * 5, name + ' zoom jump')
        assert.ok(next.to.value >= frame.to.value, name + ' moved back')
        ;[frame, dot] = [next, getDot(next, target)]
        if (half === null && time > 0.4999) half = [frame.to.value, frame.span.value, frame.middle.value]
      }
      const { last } = target
      assert.deepEqual([frame.to.value, dot], [last.time, Number(last.close)], name)
      return half
    })
    halves[0].forEach((value, index) => assert.ok(Math.abs(value - halves[1][index]) < 0.02, name + ' depends on the frame rate'))
  }
  // Nothing continuous to scroll through after a long interruption: the head restarts one second behind the new candle.
  assert.equal(stepFrame(makeFrame(before), getChartTarget([flat(9000, '50')], 60), 0.016).to.value, 9000 - 1 + 0.016)
})

test('around the target the chart widens at once, magnifies slowly and never lets the line leave the plot', () => {
  const at = (...closes) => getChartTarget(closes.map((close, index) => flat(1000 + index, String(close))), 60, 50_000)
  const [near, far] = [at(50_010), at(50_100)]
  const getProgress = (from, to) => {
    const { value } = stepFrame(makeFrame(from), to, 0.5).height
    return (value - Math.log(from.height)) / Math.log(to.height / from.height)
  }
  assert.ok(getProgress(near, far) > 0.9)
  assert.ok(getProgress(far, near) < 0.2)
  // Another time range zooms both axes together.
  assert.ok(getProgress(getChartTarget(far.candles, 3600, 50_000), near) > 0.9)

  // A price that wanders around the target and jumps for a second now and then, one close per second, at 30 frames per second.
  let [seed, price] = [7, 50_020]
  const random = () => (seed = seed * 16_807 % 2_147_483_647) / 2_147_483_647 - 0.5
  const candles = []
  for (let time = 0; time < 70; time++) candles.push(flat(time, String(price += random() * 4)))
  let frame = makeFrame(getChartTarget(candles, 60, 50_000), true)
  for (let time = 70; time < 400; time++) {
    price += random() * 6
    candles.push(flat(time, (time % 100 ? price : 50_600).toFixed(2)))
    const target = getChartTarget([...candles], 60, 50_000)
    for (let step = 0; step < 30; step++) {
      frame = stepFrame(frame, target, 1 / 30)
      const edge = Math.exp(frame.height.value) / 2
      for (let x = 0; x <= 60; x++) {
        const away = Math.abs(getPriceAt(candles, frame.to.value - 59 * x / 60, frame.shift) - frame.middle.value)
        assert.ok(away <= edge, `outside at ${time}`)
      }
    }
  }
})

/**
 * Service with one close per second from `start`, except seconds without trades (`quiet`). The cursor is the service clock.
 * Like the real endpoint, a window returns its newest `limit` candles. There is no stream, so the real store polls.
 */
function makeService({ start, cursor, quiet = () => false }) {
  const closes = new Map()
  const service = { cursor, closes, polls: [], windows: [], hold: null, reported: null, isBroken: false }
  const fill = () => { for (let time = start; time <= service.cursor; time++) if (!quiet(time) && !closes.has(time)) closes.set(time, String(time)) }
  const market = makeMarketStore({
    async loadPairs() {
      fill()
      service.polls.push(Date.now())
      if (service.isDown) return { status: 'error' }
      const updatedAt = service.reported ?? Math.max(...closes.keys())
      // Another pair that trades every second moves the service clock.
      return { status: 'ready', data: [{ code: 'AAA-USDT', price: closes.get(updatedAt), updatedAt }, { code: 'BBB-USDT', updatedAt: service.reported ?? service.cursor }] }
    },
    loadTrades: assert.fail,
    openStream: () => null,
  })
  const feed = makeRoundFeed(market, 'AAA-USDT',
    async ({ from, to, limit = 3600 }, signal) => {
      service.windows.push([from, to])
      if (to < service.cursor - 60) await service.hold
      if (signal.aborted || service.isBroken) return { status: 'error' }
      return { status: 'ready', data: [...closes].filter(([time]) => time >= from && time <= to).sort(([a], [b]) => a - b).slice(-limit).map(([time, close]) => flat(time, close)) }
    },
  )
  return Object.assign(service, { feed })
}
const settle = () => new Promise(setImmediate)
async function nextSecond() {
  mock.timers.tick(1000)
  await settle()
}
const lineRange = (seconds) => chartRanges.find((range) => range.seconds === seconds)
const times = ({ candles }) => candles.map(({ time }) => time)

test('the open round follows new seconds, keeps gaps, replaces corrections and ignores late responses', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 0, cursor: 100_000, quiet: (time) => [100_004, 100_005].includes(time) })
  const { feed } = service
  const stop = feed.subscribe(() => {})
  await settle()
  const first = feed.getState()
  assert.deepEqual([first.pair.price, first.now, first.range, first.shown, first.status], ['100000', 100_000, lineRange(60), lineRange(60), 'ready'])
  assert.ok(times(first)[0] <= 99_941)
  assert.equal(service.windows.length, 1, 'a busy pair needs one request to fill its first range')
  for (const cursor of [100_001, 100_002, 100_003, 100_006]) {
    service.cursor = cursor
    await nextSecond()
    const { pair: quote, candles } = feed.getState()
    assert.deepEqual([quote.price, candles.at(-1).time, candles.at(-1).close], [String(cursor), cursor, String(cursor)])
  }
  assert.deepEqual(times(feed.getState()).slice(-3), [100_002, 100_003, 100_006])

  const settled = feed.getState()
  const requests = service.windows.length
  await nextSecond()
  assert.equal(feed.getState(), settled, 'a repeated quote changes nothing')
  service.reported = 100_002
  await nextSecond()
  assert.equal(feed.getState(), settled, 'a late quote changes nothing')
  assert.equal(service.windows.length, requests)

  service.reported = null
  service.closes.set(100_006, '7')
  await nextSecond()
  assert.deepEqual([feed.getState().pair.price, feed.getState().candles.at(-1).close], ['7', '7'])
  assert.equal(feed.getState().candles.length, settled.candles.length)

  // A pause up to the request limit is read completely; after a longer one the chart starts again without a hole.
  service.cursor = 100_500
  await nextSecond()
  assert.deepEqual(times(feed.getState()).slice(-494), Array.from({ length: 494 }, (_, index) => 100_007 + index))
  service.cursor = 110_000
  await nextSecond()
  assert.deepEqual([feed.getState().candles.length, times(feed.getState())[0], feed.getState().status], [3600, 106_401, 'ready'])

  stop()
  const polls = service.polls.length
  await nextSecond()
  assert.equal(service.polls.length, polls)
})

test('a pair without new trades keeps its price while the chart moves on with the service clock', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 0, cursor: 100_000, quiet: (time) => time % 40 !== 0 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  await settle()
  assert.deepEqual([feed.getState().range, feed.getState().shown, feed.getState().status], [lineRange(3600), lineRange(3600), 'ready'])
  // The price at the left edge comes from the last trade before the window.
  assert.equal(times(feed.getState())[0], 96_400)
  const requests = service.windows.length
  service.cursor = 100_030
  await nextSecond()
  assert.deepEqual([feed.getState().now, feed.getState().candles.at(-1).time], [100_030, 100_000])
  assert.equal(service.windows.length, requests, 'no trade, no candle request')
  // The service stopped collecting: nothing moves.
  const stopped = feed.getState()
  await nextSecond()
  assert.equal(feed.getState(), stopped)

  feed.setRanges(candlePeriods)
  await settle()
  await settle()
  assert.deepEqual([feed.getState().range, feed.getState().shown], [candlePeriods[2], candlePeriods[2]])
  feed.setRange(candlePeriods[1])
  feed.setRanges(chartRanges)
  assert.equal(feed.getState().range, lineRange(3600), 'each chart type returns to its last range')
  feed.setRanges(candlePeriods)
  assert.equal(feed.getState().range, candlePeriods[1])
})

test('a first request that fails or finds no quote ends the loading state, and a later one recovers', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 0, cursor: 100_000 })
  service.isDown = true
  service.feed.subscribe(() => {})
  await settle()
  assert.deepEqual([service.feed.getState().status, service.feed.getState().pair], ['failed', undefined])
  service.isDown = false
  service.isBroken = true
  await nextSecond()
  assert.deepEqual([service.feed.getState().status, service.feed.getState().pair.price, service.feed.getState().candles.length], ['failed', '100000', 0])
  service.isBroken = false
  await nextSecond()
  assert.deepEqual([service.feed.getState().status, service.feed.getState().shown], ['ready', lineRange(60)])

  const quiet = makeMarketStore({ loadPairs: async () => ({ status: 'ready', data: [{ code: 'AAA-USDT', price: null, updatedAt: null }] }), loadTrades: assert.fail, openStream: () => null })
  const empty = makeRoundFeed(quiet, 'AAA-USDT', assert.fail)
  empty.subscribe(() => {})
  await settle()
  assert.deepEqual([empty.getState().status, empty.getState().candles, empty.getState().shown], ['ready', [], null])
})

test('ranges change only the shown window, load in pages and never the polling rate', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 80_000, cursor: 100_000 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  for (const seconds of [300, 900, 60, 14_400, 60]) {
    service.windows.length = 0
    feed.setRange(lineRange(seconds))
    await settle()
    const state = feed.getState()
    assert.deepEqual([state.shown, state.status], [lineRange(seconds), 'ready'])
    assert.ok(times(state)[0] <= service.cursor - seconds + 1)
    if (seconds === 60) assert.equal(service.windows.length, 0, 'returning needs no request')
    service.cursor++
    await nextSecond()
    assert.equal(feed.getState().candles.at(-1).time, service.cursor)
  }
  const { candles } = feed.getState()
  assert.ok(candles.every(({ time }, index) => index === 0 || time === candles[index - 1].time + 1), 'the pages join without holes or repeats')
  service.polls.slice(1).forEach((at, index) => assert.equal(at - service.polls[index], 1000))
})

test('a newer choice wins over a slow one, and a failed range is retried', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 95_000, cursor: 100_000 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  let release
  service.hold = new Promise((resolve) => { release = resolve })
  feed.setRange(lineRange(3600))
  await settle()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['loading', lineRange(60)], 'the old range stays until the new one is read')
  service.cursor = 100_001
  await nextSecond()
  assert.equal(feed.getState().pair.price, '100001', 'the price keeps updating')
  feed.setRange(lineRange(60))
  release()
  await settle()
  assert.deepEqual([feed.getState().range, feed.getState().shown, feed.getState().status], [lineRange(60), lineRange(60), 'ready'])
  assert.ok(feed.getState().candles.length < 100, 'the cancelled history is not applied')

  service.isBroken = true
  feed.setRange(lineRange(900))
  await settle()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['failed', null])
  service.isBroken = false
  await nextSecond()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['ready', lineRange(900)])
})

test('both chart types show the history that exists', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  // 20,000 seconds of history with 30 minutes missing.
  const service = makeService({ start: 980_000, cursor: 1_000_000, quiet: (time) => time > 990_000 && time <= 991_800 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  for (const range of [...chartRanges, ...candlePeriods]) {
    feed.setRange(range)
    await settle()
    await settle()
    assert.deepEqual([feed.getState().shown, feed.getState().status], [range, 'ready'], range.label)
  }
  assert.equal(times(feed.getState())[0], 980_000)
  assert.equal(new Set(times(feed.getState())).size, feed.getState().candles.length)
  const requests = service.windows.length
  feed.setRange(lineRange(3600))
  await settle()
  assert.equal(service.windows.length, requests, 'history that is already loaded needs no request')
})

test('trades of a window add up and anything malformed is refused', async () => {
  const second = (tradeCount, volume, close, time = 941) => ({ ...candle(time), tradeCount, volume, close })
  respond({ code: pair.code, candles: [second(3, '0.5', '100.00'), second(2, '1.25', '102.00', 942)] })
  const { data } = await loadTrades(origin, pair.code, window, signal)
  assert.deepEqual(data, [{ time: 941, trades: 3, turnover: 50 }, { time: 942, trades: 2, turnover: 127.5 }])
  assert.deepEqual([sumTrades(data, 941), sumTrades(data, 942)], [{ trades: 5, turnover: 177.5 }, { trades: 2, turnover: 127.5 }])
  assert.equal(requests[0].url, origin + '/api/market/pairs/AAA-USDT/candles?limit=60&from=941&to=1000')
  respond({ code: pair.code, candles: [] })
  assert.deepEqual((await loadTrades(origin, pair.code, window, signal)).data, [])
  for (const item of [candle(941), second(-1, '1', '1'), second(1.5, '1', '1'), second('3', '1', '1'), second(1, '-1', '1'), second(1, null, '1'), null]) {
    respond({ code: pair.code, candles: [item] })
    assert.equal((await loadTrades(origin, pair.code, window, signal)).status, 'error', JSON.stringify(item))
  }
})

test('the lists rank coins by trades, then turnover, then the signed change', () => {
  const make = (code, changePercent) => ({ code, changePercent })
  const pairs = [make('QUIET', null), make('FALL', '-9.5'), make('RISE', '10.2'), make('SMALL', '2.1'), make('BIG', '-1'), make('MOST', '-3'), make('FLAT', '0.00')]
  const activity = new Map([['MOST', { trades: 9, turnover: 1 }], ['BIG', { trades: 4, turnover: 800 }], ['SMALL', { trades: 4, turnover: 70 }]])
  const getOrder = (map) => sortPairs(pairs, map).map(({ code }) => code)
  assert.deepEqual(getOrder(activity), ['MOST', 'BIG', 'SMALL', 'RISE', 'FLAT', 'FALL', 'QUIET'])
  // Without any count only the change decides, compared as numbers.
  assert.deepEqual(getOrder(new Map()), ['RISE', 'SMALL', 'FLAT', 'BIG', 'MOST', 'FALL', 'QUIET'])
  assert.equal(pairs[0].code, 'QUIET', 'the input keeps its order')
})

test('the wallet total keeps the direction of a change that rounds to zero cents', () => {
  const price = { price: '2.50', change: '0.50' }
  assert.deepEqual(getWalletWorth({ ton: 2_000_000_000n, usdt: 1_000_000n }, price), { trend: 'up', total: '6.00', exact: '6.000000', change: '1.00', percent: '20.00' })
  assert.deepEqual(getWalletWorth({ ton: 1_000_000n, usdt: 0n }, price), { trend: 'up', total: '0.00', exact: '0.002500', change: '0.00', percent: '25.00' })
  assert.deepEqual(getWalletWorth({ ton: 1_000_000n, usdt: 0n }, { price: '2.00', change: '-0.50' }), { trend: 'down', total: '0.00', exact: '0.002000', change: '0.00', percent: '-20.00' })
  // An empty wallet did not change; a missing price or change stays unknown.
  assert.deepEqual(getWalletWorth({ ton: 0n, usdt: 0n }, undefined), { trend: 'flat', total: '0.00', exact: '0.000000', change: '0.00', percent: '0.00' })
  assert.equal(getWalletWorth({ ton: 1n, usdt: 0n }, undefined), null)
  assert.deepEqual(getWalletWorth({ ton: 1_000_000_000n, usdt: 0n }, { price: '2.50', change: null }), { trend: 'unknown', total: '2.50', exact: '2.500000', change: null, percent: null })
})

test('testnet balances come from TON Center v2, mainnet balances from v3', async (t) => {
  // The requests wait 1.1 seconds for each other: move the clock past the queue before each load.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const load = async (network, answers) => {
    const urls = []
    globalThis.fetch = async (request) => {
      urls.push(request.url)
      t.mock.timers.tick(1100)
      const answer = answers.shift()
      return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), { status: typeof answer === 'string' ? 503 : 200 })
    }
    t.mock.timers.tick(1100)
    return { balances: await loadWalletBalances(network, '0:00', signal), urls }
  }
  assert.deepEqual(await load('testnet', [{ ok: true, result: '901593211057', '@extra': 'synthetic' }]),
    { balances: { ton: 901593211057n, usdt: 0n }, urls: ['https://testnet.toncenter.com/api/v2/getAddressBalance?address=0%3A00'] })
  assert.deepEqual((await load('testnet', [{ ok: true, result: '0' }])).balances, { ton: 0n, usdt: 0n })
  // An outage, a rate limit inside the body and a number instead of text stay unknown, never 0.
  for (const answer of ['<h1>503 Service Unavailable</h1>', { ok: false, result: 'Ratelimit exceed', code: 429 }, { ok: false, result: '5' }, { ok: true, result: 5 }]) {
    assert.equal((await load('testnet', [answer])).balances, null)
  }
  const main = await load('mainnet', [{ balance: '7' }, { jetton_wallets: [] }])
  assert.deepEqual(main.balances, { ton: 7n, usdt: 0n })
  assert.deepEqual(main.urls.map((url) => new URL(url).pathname), ['/api/v3/walletInformation', '/api/v3/jetton/wallets'])
})

test('the default range follows how often a pair trades', () => {
  const now = 1_000_000
  const every = (seconds, count = 90) => Array.from({ length: count }, (_, index) => flat(now - (count - 1 - index) * seconds, '1'))
  const getLabels = (candles) => [chartRanges, candlePeriods].map((ranges) => translate(getDefaultRange(ranges, candles, now).label))
  assert.deepEqual(getLabels(every(1)), ['1分钟', '1秒'])
  assert.deepEqual(getLabels(every(5)), ['5分钟', '1分钟'])
  assert.deepEqual(getLabels(every(60)), ['1小时', '5分钟'])
  assert.deepEqual(getLabels(every(600)), ['1天', '1小时'])
  assert.deepEqual(getLabels([flat(now - 30, '1')]), ['1分钟', '1分钟'], 'a single trade')
})

test('without trades the line holds the last price instead of drawing a slope', () => {
  const candles = [flat(1000, '1'), flat(1002, '2'), flat(1062, '3')]
  const line = holdPrices(candles, 1100)
  assert.deepEqual(line.map(({ time, close }) => [time, close]), [[1000, '1'], [1002, '2'], [1060, '2'], [1062, '3'], [1100, '3']])
  assert.ok(candles.every((item) => line.includes(item)), 'the service data is unchanged')
  assert.deepEqual(holdPrices(candles, 1062).at(-1), candles[2])
  assert.deepEqual(holdPrices([], 1100), [])

  // The clock runs on without a trade, then one arrives: what was already drawn stays as it was.
  const shift = { time: 0, value: 0, speed: 0 }
  const quiet = holdPrices(candles.slice(0, 2), 1061)
  const traded = holdPrices(candles, 1062)
  for (let time = 1000; time <= 1060; time += 0.25) {
    assert.ok(Math.abs(getPriceAt(quiet, time, shift) - getPriceAt(traded, time, shift)) < 1e-9, String(time))
  }
})

test('candles merge whole periods and keep the exact prices', () => {
  const second = (time, open, high, low, close) => ({ time, open, high, low, close })
  const candles = [
    second(119, '1', '1', '1', '1'), second(120, '5.10', '5.20', '5.00', '5.15'), second(121, '5.15', '9.90', '5.15', '6'),
    second(179, '6', '10.10', '4.90', '7.00'), second(240, '7', '7', '7', '7'),
  ]
  // A period without trades is a flat candle at the previous close, up to the service clock.
  assert.deepEqual(groupCandles(candles, 60, 120, 305), [
    second(120, '5.10', '10.10', '4.90', '7.00'), second(180, '7.00', '7.00', '7.00', '7.00'), second(240, '7', '7', '7', '7'), second(300, '7', '7', '7', '7'),
  ])
  assert.deepEqual(groupCandles(candles, 60, 600, 665).map(({ time, close }) => [time, close]), [[600, '7'], [660, '7']], 'no trade in the whole window')
  assert.deepEqual(groupCandles(candles.slice(1, 3), 60, 0, 125).map(({ time }) => time), [120], 'nothing before the first trade')
  // 30 candles per period. The history limit cuts only the two longest, at the start of a whole candle.
  const now = 1_700_000_123
  for (const { barSeconds, ...period } of candlePeriods) {
    const start = getRangeStart(now, { ...period, barSeconds })
    assert.equal(period.seconds, 30 * barSeconds)
    if (barSeconds < 14_400) assert.equal(start, now - period.seconds + 1)
    else assert.ok(start % barSeconds === 0 && now - start < 48 * 3600 && now - start > 48 * 3600 - barSeconds)
  }
  assert.match(formatTick(now, 10), /^\d\d:\d\d:\d\d$/)
  assert.match(formatTick(now, 300), /^\d\d:\d\d$/)
  assert.match(formatTick(now, 86_400), /^\d\d\/\d\d$/)
})
