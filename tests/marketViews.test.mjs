import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './helpers/tsx-loader.mjs'

// Render the real screens with synthetic market state in place of the request hooks. Nothing is requested.
globalThis.document = { documentElement: { dataset: {} } }
const unloadComponents = loadComponents()
const buttons = []
globalThis.testElement = (tag, props, ...children) => {
  const element = createElement(tag, props, ...children)
  if (tag === 'button') buttons.push(element.props)
  return element
}
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/screens/RoundScreen.tsx')) {
      // Static rendering runs no state updates, so the sheet and its step start from test values.
      const loaded = next(url, context)
      const source = String(loaded.source)
      const stepped = source.replace(/useState\((null|["']amount["'])\)/g, (_, initial) => `useState(globalThis.testSheet?.${initial === 'null' ? 'side' : 'step'} ?? ${initial})`)
      assert.equal(stepped.split('testSheet').length, 3)
      return { ...loaded, source: stepped }
    }
    if (!url.endsWith('/src/useMarket.ts')) return next(url, context)
    return { shortCircuit: true, format: 'module', source: `
      export const usePairs = () => globalThis.testMarket.pairs
      export const useRoundMarket = (code, isEnabled) => globalThis.testMarket.round(code, isEnabled)
      export const usePair = () => {}
      export const useCandles = () => {}
    ` }
  },
})
after(() => {
  hooks.deregister()
  unloadComponents()
  delete globalThis.document
  delete globalThis.testMarket
  delete globalThis.testSheet
})
const { NavContext } = await import('../src/nav.tsx')
const { MarketScreen } = await import('../src/screens/MarketScreen.tsx')
const { PairsScreen } = await import('../src/screens/PairsScreen.tsx')
const { RoundScreen } = await import('../src/screens/RoundScreen.tsx')

const updatedAt = 1_700_003_600 // 200 s into its 5-minute round
const btc = {
  code: 'BTC-USDT', base: 'BTC', quote: 'USDT', price: '46377.00', change: '-599.00', changePercent: '-1.2751',
  high: '46984.00', low: '46331.00', updatedAt,
}
const eth = { ...btc, code: 'ETH-USDT', base: 'ETH', price: '1548.90', change: '0.40', changePercent: '0.0258' }
const ton = { ...btc, code: 'TON-USDT', base: 'TON', price: null, change: null, changePercent: null, updatedAt: null }
const unlisted = { ...btc, code: 'ZZZ-USDT', base: 'ZZZ' }
const ready = (data) => ({ result: { status: 'ready', data } })
// Loading, failure, unconfigured and empty lists must all look like the original page without values.
const withoutData = [{ result: null }, { result: { status: 'error' } }, { result: { status: 'unconfigured' } }, ready([])]
const addedStates = /行情同步中|行情加载失败|暂无|未启用|重试|market-status|token-letter/
const from = updatedAt - 59
const candles = [[0, '46370.00'], [19, '46390.00'], [59, '46377.00']]
  .map(([offset, close]) => ({ time: from + offset, open: close, high: close, low: close, close }))
const live = { selected: btc, data: btc, candles, status: 'ready' }

let events = []
function setMarket(pairs, round = {}) {
  globalThis.testMarket = {
    pairs,
    round: (pair, isEnabled) => {
      events.push(['round', pair, isEnabled])
      return { selected: pair, data: undefined, candles: [], shown: 60, seconds: 60, status: 'loading', setSeconds: (seconds) => events.push(seconds), ...round }
    },
  }
}
function render(component, props) {
  buttons.length = 0
  events = []
  const navigation = { screen: { kind: 'tab', tab: 'market' }, back() {}, push: (next) => events.push(next), tab: (next) => events.push(next) }
  return renderToStaticMarkup(createElement(NavContext, { value: navigation }, createElement(component, props)))
}
function click(match) {
  const matches = buttons.filter((props) => match(props))
  assert.ok(matches.length, 'button not found')
  events = []
  matches.forEach((props) => props.onClick())
  return events
}
const byClass = (name) => (props) => props.className === name
const getRows = (html) => [...html.matchAll(/class="market-row".*?<b>(.*?)<\/b><small>(.*?)<\/small>.*?<b>(.*?)<\/b>.*?<small class="tone-muted">(.*?)<\/small>/g)]
  .map((row) => row.slice(1).join('|'))
beforeEach(() => setMarket(ready([btc, eth, ton, unlisted])))

test('the asset card shows unknown wallet values and the five original rows open their rounds', () => {
  const html = render(MarketScreen)
  // 我的资产是已连接钱包的总值和涨跌，没有余额来源，不能用行情代替。
  assert.match(html, /<section class="summit" aria-label="我的资产，总值和涨跌未知"><span class="summit-price">--<\/span>/)
  assert.match(html, /class="summit-change"><span>--<\/span><span>--<\/span>/)
  assert.match(html, /class="summit-qr".*class="summit-mesh"/)
  assert.deepEqual(getRows(html), ['BTC|Bitcoin|46,377.00|--', 'ETH|Ethereum|1,548.90|--', 'TON|Toncoin|--|--',
    'XRP|XRP Ledger|--|--', 'BNB|BNB Chain|--|--'])
  assert.equal(buttons.filter(byClass('summit')).length, 0)
  // Rows without quotes are static, as on the pair list.
  assert.deepEqual(click(byClass('market-row')), [btc, eth, ton].map((pair) => ({ kind: 'round', phase: 'open', pair })))
  assert.deepEqual(click(byClass('link')), [{ kind: 'pairs' }])
})

test('without data both lists keep the original rows and add no status, retry or sample value', () => {
  for (const state of withoutData) {
    setMarket(state)
    const home = render(MarketScreen)
    assert.equal(getRows(home).length, 5)
    assert.match(home, /class="summit-price">--<\/span>/)
    assert.equal(buttons.filter(byClass('market-row')).length, 0)
    const pairs = render(PairsScreen)
    assert.equal(getRows(pairs).length, 6)
    assert.equal(buttons.filter(byClass('market-row')).length, 0)
    for (const html of [home, pairs]) {
      assert.doesNotMatch(html, addedStates)
      assert.doesNotMatch(html, /\$|%|>[\d,]+\.\d+</)
    }
  }
})

test('choosing a pair with quotes opens the original round page for that pair', () => {
  const html = render(PairsScreen)
  assert.match(html, /class="recent-name">--<i>\/<\/i>--/)
  assert.match(html, /class="section-note">本轮涨跌</)
  assert.deepEqual(getRows(html), ['SOL / USDT|Solana|--|--', 'BTC / USDT|Bitcoin|46,377.00|--', 'ETH / USDT|Ethereum|1,548.90|--',
    'TON / USDT|Toncoin|--|--', 'BNB / USDT|BNB Chain|--|--', 'XRP / USDT|XRP Ledger|--|--'])
  // Rows without quotes are static, like the original rows that could not be opened.
  assert.deepEqual(click(byClass('market-row')), [btc, eth, ton].map((pair) => ({ kind: 'round', phase: 'open', pair })))
  assert.deepEqual(click(byClass('recent')), [{ kind: 'round', phase: 'open', pair: undefined }])
})

test('the open round shows live values in the original price and chart positions', () => {
  setMarket(ready([]), live)
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  assert.deepEqual(events[0], ['round', btc, true])
  assert.match(html, /class="price-now">\$46,377\.00</)
  assert.match(html, /<span class="pill tone-muted">--<\/span><span class="tone-muted">--<\/span>/)
  assert.match(html, /aria-label="本轮价格走势示意图"/)
  assert.equal(html.match(/class="chart-y chart-tick"/g).length, 5)
  assert.match(html, /class="chart-line".*<polyline points="-59,[-\d.]+ -40,[-\d.]+ 0,0.000".*class="chart-dot"/)
  // The hover line appears only under a pointer.
  assert.doesNotMatch(html, /chart-cross/)
  assert.equal(html.match(/class="chart-time tone-brand"[^>]*>\d\d:\d\d:\d\d</g).length, 1)
  const ranges = buttons.filter((props) => 'aria-pressed' in props)
  assert.deepEqual(ranges.map((props) => props['aria-pressed']), [true, false, false, false, false, false])
  ranges.forEach((props) => props.onClick())
  assert.deepEqual(events.slice(1), [60, 300, 900, 3600, 14_400, 86_400])
  assert.match(html, /目标价<\/span><b>未知<\/b>/)
  assert.doesNotMatch(html, /SOL|104\.80|\$100\.00|NaN|Infinity/)
  assert.deepEqual(click(byClass('round-pair')), [{ kind: 'pairs' }])
  assert.deepEqual(click((props) => props['aria-label'] === '返回'), ['market'])
})

test('an unavailable range says so and shows no line from another range', () => {
  for (const [status, text] of [['partial', '1天走势暂不可用，现有行情不足1天'], ['failed', '1天走势暂不可用，正在重新获取']]) {
    setMarket(ready([]), { ...live, seconds: 86_400, shown: null, status })
    const html = render(RoundScreen, { phase: 'open', pair: btc })
    assert.match(html, new RegExp(`role="status">${text}<`))
    assert.match(html, /class="price-now">\$46,377\.00</)
    assert.doesNotMatch(html, /chart-line|chart-dot/)
  }
})

test('24-hour changes never stand in for the round change of the original design', () => {
  setMarket(ready([btc, eth, ton]), live)
  for (const [component, props] of [[MarketScreen], [PairsScreen], [RoundScreen, { phase: 'open', pair: btc }]]) {
    assert.doesNotMatch(render(component, props), /24 小时|1\.28%|0\.03%|599|0\.40|[↗↘▲▼]/)
  }
})

test('values without a data source stay empty in their original fields', () => {
  setMarket(ready([]), live)
  const samples = /01:50|500\.00|400\.00|80%|0x8a|EQC2|12:0\d|0\.20|119\.80|298\.00|320\.00|0\.04|UQBu|SOL|示例可用/
  const page = render(RoundScreen, { phase: 'open', pair: btc })
  assert.doesNotMatch(page, samples)
  assert.match(page, /距封盘<\/span>--:--/)
  assert.equal(page.match(/-- · --%/g).length, 2)
  assert.match(page, /总资产<\/span><b>-- USDT<\/b>/)
  assert.match(page, /class="pool-bar"><span class="up" style="flex-grow:1"><\/span><span class="down" style="flex-grow:1">/)
  assert.equal(page.match(/<tr><td>--<\/td><td>--:--<\/td><td>--<\/td><\/tr>/g).length, 5)
  for (const side of ['up', 'down']) {
    for (const [step, unknown] of [['amount', 3], ['confirm', 6], ['wallet', 0]]) {
      globalThis.testSheet = { side, step }
      const html = render(RoundScreen, { phase: 'open', pair: btc })
      const sheet = html.slice(html.indexOf('<dialog'))
      assert.match(sheet, new RegExp('class="sheet sheet-' + step))
      assert.doesNotMatch(sheet, samples)
      assert.equal(sheet.split('未知').length - 1, unknown, side + ' ' + step)
    }
  }
  globalThis.testSheet = undefined
})

test('a round without data keeps the chart frame, the chosen pair and the order buttons', () => {
  for (const [pair, round] of [[undefined, {}], [btc, {}], [ton, { data: ton }], [btc, { data: btc }]]) {
    setMarket({ result: null }, round)
    const html = render(RoundScreen, { phase: 'open', pair })
    assert.match(html, new RegExp(pair ? `${pair.base} / USDT<span class="sr-only">` : '-- / --<span class="sr-only">'))
    assert.equal(html.match(/class="chart-y"><i><\/i>--</g).length, 5)
    assert.match(html, /class="chart-x">(<span>--:--<\/span>){6}<\/span>/)
    assert.doesNotMatch(html, addedStates)
    assert.doesNotMatch(html, /104\.80|\$100\.00|chart-line|chart-dot|SOL/)
    assert.equal(buttons.filter(({ className }) => /^primary (up|down)$/.test(className)).length, 2)
  }
})

test('sealed rounds keep the original SOL demo and request no market data', () => {
  for (const phase of ['closed', 'settling', 'closed-down', 'settling-down']) {
    const html = render(RoundScreen, { phase })
    assert.equal(events[0][2], false)
    assert.match(html, /SOL \/ USDT.*\$103\.00.*\+3\.00%.*class="chart-full".*\$100\.00/)
    assert.equal(buttons.filter((props) => 'aria-pressed' in props).length, 0)
  }
})
