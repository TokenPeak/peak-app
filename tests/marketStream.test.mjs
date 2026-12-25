import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'
import { parseStreamCandle } from '../src/api/marketApi.ts'
import { chartRanges } from '../src/market.ts'
import { makeMarketStore } from '../src/marketStore.ts'
import { openMarketStream } from '../src/marketStream.ts'
import { makeRoundFeed } from '../src/roundFeed.ts'

// Synthetic values only; no connection leaves this process. The real partysocket runs on a socket the tests control.
// Messages have the shape read from wss://api.tokenpeak.online/ws/market on 2026-12-26.
const originalSocket = globalThis.WebSocket
const sockets = []
class TestSocket extends EventTarget {
  readyState = 0
  sent = []
  constructor(url) {
    super()
    this.url = url
    sockets.push(this)
  }
  send(text) { this.sent.push(JSON.parse(text)) }
  close() { this.readyState = 3 }
  open() {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }
  drop() {
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }))
  }
  receive(message) {
    if (this.readyState === 1) this.dispatchEvent(new MessageEvent('message', { data: typeof message === 'string' ? message : JSON.stringify(message) }))
  }
  confirm() { this.sent.filter(({ op }) => op === 'subscribe').forEach(({ pairs }) => this.receive({ type: 'subscribed', pairs })) }
}
const latest = () => sockets.at(-1)
const settle = () => new Promise(setImmediate)
/** Steps of 50 ms with the real promises settled between them. */
async function pass(ms) {
  for (let left = ms; left > 0; left -= 50) {
    mock.timers.tick(50)
    await settle()
  }
}
const makeMessage = (pair, time, close = String(time), tradeCount = 1) => ({
  type: 'candle', pair, time, open: close, high: close, low: close, close, volume: '2', tradeCount, source: 'synthetic',
})

beforeEach(() => {
  sockets.length = 0
  globalThis.WebSocket = TestSocket
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
})
afterEach(() => mock.timers.reset())
after(() => {
  globalThis.WebSocket = originalSocket
  delete globalThis.window
  delete globalThis.document
})

test('a stream message is checked like a candle of the HTTP service', () => {
  const message = makeMessage('AAA-USDT', 1000, '2.50', 3)
  assert.deepEqual(parseStreamCandle(message), { code: 'AAA-USDT', time: 1000, open: '2.50', high: '2.50', low: '2.50', close: '2.50', trades: 3, turnover: 5 })
  for (const change of [{ pair: '../me' }, { pair: undefined }, { time: '1000' }, { close: 2.5 }, { close: '-1' }, { high: null }, { volume: 'NaN' }, { tradeCount: -1 }]) {
    assert.equal(parseStreamCandle({ ...message, ...change }), null, JSON.stringify(change))
  }
  for (const value of [null, 'candle', [message]]) assert.equal(parseStreamCandle(value), null)
})

test('the stream counts as live only while every pair is confirmed and data arrives', async (t) => {
  const events = []
  const stream = openMarketStream('https://api.example.invalid', {
    onStart: (from) => events.push(['start', from]), onCandle: ({ code, time }) => events.push([code, time]), onStop: () => events.push(['stop']),
  })
  t.after(() => stream.close())
  const read = () => events.splice(0)
  await pass(50)
  assert.equal(latest().url, 'wss://api.example.invalid/ws/market')
  latest().open()
  assert.deepEqual(latest().sent, [], 'nothing to subscribe to yet')
  stream.setPairs(['AAA-USDT', 'BBB-USDT'])
  assert.deepEqual(latest().sent, [{ op: 'subscribe', pairs: ['AAA-USDT', 'BBB-USDT'] }])
  latest().receive({ type: 'error', message: 'synthetic' })
  latest().receive({ type: 'subscribed', pairs: ['AAA-USDT'] })
  latest().receive(makeMessage('AAA-USDT', 1000))
  assert.deepEqual(read(), [], 'a pair is not confirmed')
  latest().receive({ type: 'subscribed', pairs: ['BBB-USDT'] })
  for (const message of ['{', 'null', { ...makeMessage('AAA-USDT', 1001), close: 1 }, makeMessage('ZZZ-USDT', 1001)]) latest().receive(message)
  assert.deepEqual(read(), [])
  latest().receive(makeMessage('AAA-USDT', 1001))
  latest().receive(makeMessage('BBB-USDT', 1001))
  assert.deepEqual(read(), [['start', 1001], ['AAA-USDT', 1001], ['BBB-USDT', 1001]])

  // Only the difference is sent, and a new pair has to be confirmed first.
  stream.setPairs(['BBB-USDT', 'AAA-USDT'])
  assert.equal(latest().sent.length, 1)
  stream.setPairs(['BBB-USDT', 'CCC-USDT'])
  assert.deepEqual(latest().sent.slice(1), [{ op: 'unsubscribe', pairs: ['AAA-USDT'] }, { op: 'subscribe', pairs: ['CCC-USDT'] }])
  latest().receive(makeMessage('BBB-USDT', 1002))
  assert.deepEqual(read(), [['stop']])
  latest().receive({ type: 'subscribed', pairs: ['CCC-USDT'] })
  latest().receive(makeMessage('BBB-USDT', 1003))
  assert.deepEqual(read(), [['start', 1003], ['BBB-USDT', 1003]])

  // Silence: one ping. An answer keeps the connection, but only new data makes it live again.
  await pass(10_000)
  assert.deepEqual([read(), latest().sent.at(-1), sockets.length], [[['stop']], { op: 'ping' }, 1])
  latest().receive({ type: 'pong', ts: 1 })
  await pass(4000)
  assert.equal(sockets.length, 1)
  latest().receive(makeMessage('BBB-USDT', 1010))
  assert.deepEqual(read(), [['start', 1010], ['BBB-USDT', 1010]])
  // No answer at all: a new connection subscribes to everything again.
  await pass(15_000)
  assert.deepEqual([read(), sockets.length, sockets[0].readyState], [[['stop']], 2, 3])
  latest().open()
  assert.deepEqual(latest().sent, [{ op: 'subscribe', pairs: ['BBB-USDT', 'CCC-USDT'] }])
})

test('a lost connection backs off, and a phone that comes back does not wait for it', async (t) => {
  const stream = openMarketStream('https://api.example.invalid', { onStart() {}, onCandle() {}, onStop() {} })
  t.after(() => stream.close())
  await pass(50)
  const gaps = []
  for (let attempt = 0; attempt < 7; attempt++) {
    const [count, droppedAt] = [sockets.length, Date.now()]
    latest().drop()
    for (let wait = 0; sockets.length === count && wait < 700; wait++) await pass(50)
    gaps.push((Date.now() - droppedAt) / 1000)
  }
  assert.ok(gaps[0] >= 1 && gaps[0] <= 2.05, String(gaps))
  gaps.slice(1).forEach((gap, index) => assert.ok(gap > gaps[index] || gap >= 30, String(gaps)))
  assert.ok(gaps.at(-1) <= 30.05, String(gaps))

  for (const wake of [() => globalThis.document.dispatchEvent(new Event('visibilitychange')), () => globalThis.window.dispatchEvent(new Event('online'))]) {
    latest().drop()
    await pass(200)
    const count = sockets.length
    wake()
    await pass(50)
    assert.equal(sockets.length, count + 1)
  }
  globalThis.document.visibilityState = 'hidden'
  latest().drop()
  const count = sockets.length
  globalThis.document.dispatchEvent(new Event('visibilitychange'))
  await pass(200)
  assert.equal(sockets.length, count)
  stream.close()
  await pass(60_000)
  assert.equal(sockets.length, count, 'a closed stream never connects again')
})

/** Service with a trade of AAA every second and one of BBB every 60 seconds. It saves before it streams, like the real one. */
function makeService(cursor) {
  const saved = { 'AAA-USDT': new Map(), 'BBB-USDT': new Map() }
  const service = { cursor, saved, pairReads: 0, windows: [], tradeReads: [], isDown: false }
  const save = (time) => {
    saved['AAA-USDT'].set(time, String(time))
    if (time % 60 === 0) saved['BBB-USDT'].set(time, String(time))
  }
  for (let time = cursor - 5000; time <= cursor; time++) save(time)
  service.market = makeMarketStore({
    async loadPairs() {
      service.pairReads++
      if (service.isDown) return { status: 'error' }
      return { status: 'ready', data: Object.entries(saved).map(([code, closes]) => {
        const updatedAt = [...closes.keys()].at(-1)
        // The price 24 hours ago is always 500.
        const price = closes.get(updatedAt)
        return { code, base: code.slice(0, 3), quote: 'USDT', price, change: String(price - 500), changePercent: (price / 5 - 100).toFixed(4), updatedAt }
      }) }
    },
    async loadTrades(code, { from, to }) {
      service.tradeReads.push(code)
      return { status: 'ready', data: [...saved[code].keys()].filter((time) => time >= from && time <= to).map((time) => ({ time, trades: 1, turnover: 2 * time })) }
    },
    openStream: (handlers) => openMarketStream('https://api.example.invalid', handlers),
  })
  service.makeFeed = (code) => makeRoundFeed(service.market, code, async ({ from, to, limit }) => {
    service.windows.push([from, to])
    const all = [...saved[code]].filter(([time]) => time >= from && time <= to).slice(-(limit ?? 3600))
    return { status: 'ready', data: all.map(([time, close]) => ({ time, open: close, high: close, low: close, close })) }
  })
  /** One second later. A lost second is saved but never streamed. */
  service.next = async ({ isLost = false } = {}) => {
    save(++service.cursor)
    if (!isLost) for (const [code, closes] of Object.entries(saved)) if (closes.has(service.cursor)) latest().receive(makeMessage(code, service.cursor))
    await pass(1000)
  }
  /** Answers the next connection attempt. */
  service.connect = async () => {
    for (let wait = 0; latest()?.readyState !== 0 && wait < 700; wait++) await pass(50)
    assert.equal(latest().readyState, 0, 'no new connection attempt')
    latest().open()
    latest().confirm()
  }
  service.count = () => {
    const counts = [service.pairReads, service.windows.length, service.tradeReads.length]
    service.pairReads = service.windows.length = service.tradeReads.length = 0
    return counts
  }
  return service
}
const assertComplete = ({ candles }, cursor) => {
  assert.equal(candles.at(-1).time, cursor)
  assert.ok(candles.every(({ time }, index) => !index || time === candles[index - 1].time + 1), 'the chart has a hole')
}

test('live prices reach the lists and the chart with two quote reads a minute instead of sixty', async (t) => {
  const service = makeService(100_020)
  const feed = service.makeFeed('AAA-USDT')
  t.after(feed.subscribe(() => {}))
  t.after(() => service.market.stop())
  await service.connect()
  for (let second = 0; second < 3; second++) await service.next()
  assertComplete(feed.getState(), service.cursor)

  service.count()
  let price = feed.getState().pair.price
  for (let second = 0; second < 60; second++) {
    await service.next()
    const { result, now } = service.market.getState()
    const { price: shown, change, changePercent } = result.data[0]
    assert.deepEqual([shown, change, changePercent, now], [String(service.cursor), String(service.cursor - 500), (service.cursor / 5 - 100).toFixed(4), service.cursor])
    assert.notEqual(feed.getState().pair.price, price)
    price = feed.getState().pair.price
    assertComplete(feed.getState(), service.cursor)
  }
  const [pairReads, windows] = service.count()
  assert.ok(pairReads <= 2 && windows <= 2, `${pairReads} quote reads, ${windows} candle reads`)

  // The service corrects a second after a late trade, also one that is not the newest.
  const corrected = service.cursor - 2
  latest().receive(makeMessage('AAA-USDT', corrected, '7'))
  await pass(100)
  assert.equal(feed.getState().candles.find(({ time }) => time === corrected).close, '7')
  assert.equal(service.market.getState().result.data[0].price, String(service.cursor))

  // A second the stream never sent comes with the next check.
  await service.next({ isLost: true })
  await service.next()
  for (let second = 0; second < 32; second++) await service.next()
  assertComplete(feed.getState(), service.cursor)
})

test('a broken stream falls back to polling, and the seconds without it are read afterwards', async (t) => {
  const service = makeService(100_020)
  const [busy, quiet] = [service.makeFeed('AAA-USDT'), service.makeFeed('BBB-USDT')]
  t.after(busy.subscribe(() => {}))
  t.after(quiet.subscribe(() => {}))
  t.after(() => service.market.stop())
  await pass(50)
  assert.equal(busy.getState().status, 'ready', 'the first prices do not wait for the stream')
  for (let second = 0; second < 5; second++) await service.next()
  assertComplete(busy.getState(), service.cursor)
  assert.ok(service.count()[0] >= 5, 'polls once a second without a stream')
  await service.connect()
  for (let second = 0; second < 3; second++) await service.next()
  service.count()
  for (let second = 0; second < 5; second++) await service.next()
  assert.deepEqual(service.count(), [0, 0, 0], 'live')

  latest().drop()
  for (let second = 0; second < 10; second++) await service.next()
  assertComplete(busy.getState(), service.cursor)
  assert.ok(service.count()[0] >= 10)
  await service.connect()
  for (let second = 0; second < 3; second++) await service.next()

  // Nothing answers for a while: the last prices stay. Then the stream and the service return in the same second,
  // after a short outage well before the regular check. Each outage contains a trade of the quiet pair.
  for (const seconds of [8, 70]) {
    while (service.cursor % 60 !== 57) await service.next()
    service.isDown = true
    latest().drop()
    const { result } = service.market.getState()
    for (let second = 0; second < seconds; second++) await service.next()
    assert.equal(service.market.getState().result, result)
    await service.connect()
    service.isDown = false
    await service.next()
    service.count()
    for (let second = 0; second < 3; second++) await service.next()
    assert.deepEqual(service.count(), [0, 0, 0], 'live again')
    assertComplete(busy.getState(), service.cursor)
    assert.equal(quiet.getState().candles.at(-1).time, Math.floor(service.cursor / 60) * 60)
    assert.equal(quiet.getState().now, service.cursor)
  }
  assert.equal(busy.getState().shown, chartRanges[0])
})

test('trade counts continue from the stream, and leaving the market closes the connection', async () => {
  const service = makeService(100_020)
  const { market } = service
  const { signal } = new AbortController()
  const leave = market.subscribe(() => {}, 3000)
  await service.connect()
  for (let second = 0; second < 3; second++) await service.next()
  const count = async () => (await market.loadActivity('AAA-USDT', signal)).data.trades
  service.count()
  assert.equal(await count(), 300)
  for (let second = 0; second < 60; second++) await service.next()
  assert.equal(await count(), 300)
  assert.equal(service.count()[2], 1, 'the second count needs no request')
  latest().drop()
  await pass(50)
  assert.equal(await count(), 300)
  assert.equal(service.count()[2], 1, 'without a stream it is read again')
  await pass(2000)
  await service.connect()

  // Another page within 30 seconds keeps the connection and the prices.
  const open = sockets.length
  leave()
  for (let second = 0; second < 20; second++) await service.next()
  const leaveAgain = market.subscribe(() => {}, 3000)
  assert.equal(market.getState().result.data[0].price, String(service.cursor))
  leaveAgain()
  for (let second = 0; second < 31; second++) await service.next()
  assert.deepEqual([market.getState().result, latest().readyState, sockets.length], [null, 3, open])
  service.count()
  await pass(60_000)
  assert.deepEqual([sockets.length, service.count()], [open, [0, 0, 0]])
})
