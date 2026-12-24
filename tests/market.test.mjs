import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { getPriceAt, isSettled, makeFrame, stepFrame } from '../src/chartMotion.ts'
import {
  candlePeriods, chartRanges, formatDelta, formatPercent, formatPrice, formatTick, formatUsd, getChartTarget, getLineCandles, getRangeStart, getTrend,
  groupCandles,
} from '../src/market.ts'
import { makeRoundFeed } from '../src/roundFeed.ts'
import { loadCandles, loadPair, loadPairs } from '../src/api/marketApi.ts'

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

/** Service with one close per second from `start`, except `missing` seconds. The cursor is the latest candle. */
function makeService({ start, cursor, missing = () => false }) {
  const closes = new Map()
  const service = { cursor, closes, polls: [], windows: [], hold: null, reported: null, isBroken: false }
  const fill = () => { for (let time = start; time <= service.cursor; time++) if (!missing(time) && !closes.has(time)) closes.set(time, String(time)) }
  const feed = makeRoundFeed(
    async () => {
      fill()
      service.polls.push(Date.now())
      const updatedAt = service.reported ?? service.cursor
      return { status: 'ready', data: { code: 'AAA-USDT', price: closes.get(updatedAt), updatedAt } }
    },
    async ({ from, to }, signal) => {
      service.windows.push([from, to])
      if (to < service.cursor - 60) await service.hold
      if (signal.aborted || service.isBroken) return { status: 'error' }
      return { status: 'ready', data: [...closes].filter(([time]) => time >= from && time <= to).sort(([a], [b]) => a - b).map(([time, close]) => flat(time, close)) }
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
  const service = makeService({ start: 0, cursor: 100_000, missing: (time) => [100_004, 100_005].includes(time) })
  const { feed } = service
  const stop = feed.subscribe(() => {})
  await settle()
  assert.deepEqual([times(feed.getState())[0], feed.getState().pair.price], [99_941, '100000'])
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

  // After a long pause the old candles no longer connect to the new ones.
  service.cursor = 100_500
  await nextSecond()
  assert.equal(times(feed.getState())[0], 100_441)

  stop()
  const polls = service.polls.length
  await nextSecond()
  assert.equal(service.polls.length, polls)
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
    assert.ok(service.windows.every(([from, to]) => to - from < 3600))
    if (seconds === 60) assert.equal(service.windows.length, 0, 'returning needs no request')
    service.cursor++
    await nextSecond()
    assert.equal(feed.getState().candles.at(-1).time, service.cursor)
  }
  const state = feed.getState()
  assert.equal(new Set(times(state)).size, state.candles.length)
  service.polls.slice(1).forEach((at, index) => assert.equal(at - service.polls[index], 1000))
})

test('a range without full coverage is unavailable, and a newer choice wins over a slow one', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const service = makeService({ start: 95_000, cursor: 100_000 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  for (const seconds of [14_400, 86_400]) {
    service.windows.length = 0
    feed.setRange(lineRange(seconds))
    await settle()
    assert.deepEqual([feed.getState().status, feed.getState().shown], ['partial', null])
    assert.equal(service.windows.length, 1, 'the missing start is enough to stop')
  }
  service.cursor = 100_001
  await nextSecond()
  assert.equal(feed.getState().pair.price, '100001', 'the price keeps updating')

  let release
  service.hold = new Promise((resolve) => { release = resolve })
  feed.setRange(lineRange(3600))
  await settle()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['loading', null])
  feed.setRange(lineRange(60))
  release()
  await settle()
  assert.deepEqual([feed.getState().range, feed.getState().shown, feed.getState().status], [lineRange(60), lineRange(60), 'ready'])
  assert.ok(feed.getState().candles.length < 100, 'the cancelled history is not applied')

  service.isBroken = true
  feed.setRange(lineRange(900))
  await settle()
  assert.equal(feed.getState().status, 'failed')
  service.isBroken = false
  await nextSecond()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['ready', lineRange(900)])
})

test('the candlestick chart shows the history that exists, and the line chart never joins its gaps', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  // 20,000 seconds of history with 30 minutes missing.
  const service = makeService({ start: 980_000, cursor: 1_000_000, missing: (time) => time > 990_000 && time <= 991_800 })
  const { feed } = service
  feed.subscribe(() => {})
  await settle()
  for (const period of candlePeriods) {
    feed.setRange(period)
    await settle()
    await settle()
    assert.deepEqual([feed.getState().shown, feed.getState().status], [period, 'ready'], period.label)
    assert.ok(service.windows.every(([from, to]) => to - from < 3600))
  }
  assert.equal(times(feed.getState())[0], 980_000)
  assert.equal(new Set(times(feed.getState())).size, feed.getState().candles.length)
  const requests = service.windows.length
  feed.setRange(lineRange(14_400))
  await settle()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['partial', null])
  feed.setRange(lineRange(3600))
  await settle()
  assert.deepEqual([feed.getState().status, feed.getState().shown], ['ready', lineRange(3600)])
  assert.equal(service.windows.length, requests, 'history that is already loaded needs no request')
})

test('candles merge whole periods and keep the exact prices', () => {
  const second = (time, open, high, low, close) => ({ time, open, high, low, close })
  const candles = [
    second(119, '1', '1', '1', '1'), second(120, '5.10', '5.20', '5.00', '5.15'), second(121, '5.15', '9.90', '5.15', '6'),
    second(179, '6', '10.10', '4.90', '7.00'), second(240, '7', '7', '7', '7'),
  ]
  assert.deepEqual(groupCandles(candles, 60, 120), [
    second(120, '5.10', '10.10', '4.90', '7.00'), second(240, '7', '7', '7', '7'),
  ])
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
