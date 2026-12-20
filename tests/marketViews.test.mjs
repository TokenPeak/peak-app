import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './helpers/tsx-loader.mjs'

// Render the real components with synthetic query states. Effects do not run here, so nothing is requested.
globalThis.document = { documentElement: { dataset: {} } }
const unloadComponents = loadComponents()
after(() => {
  unloadComponents()
  delete globalThis.document
})
const { NavContext } = await import('../src/nav.tsx')
const { MarketContent, MarketList } = await import('../src/ui/market.tsx')
const { PriceChart } = await import('../src/ui/PriceChart.tsx')
const { MarketScreen } = await import('../src/screens/MarketScreen.tsx')
const { PairScreen } = await import('../src/screens/PairScreen.tsx')
const { PairsScreen } = await import('../src/screens/PairsScreen.tsx')

const pair = {
  code: 'AAA-USDT', base: 'AAA', quote: 'USDT', price: '1234.50', change: '-1.50', changePercent: '-0.1214',
  high: '1300.00', low: '1200.00', updatedAt: 1000,
}
const render = (type, props) => renderToStaticMarkup(createElement(type, props))
const renderState = (result, isLoading = false) => render(MarketContent, {
  query: { result, isLoading, reload() {} }, empty: list => list.length ? null : 'EMPTY', children: list => 'DATA ' + list.length,
})

test('each request state has one distinct, announced message', () => {
  assert.match(renderState(null, true), /aria-busy="true".*role="status".*行情加载中/)
  assert.doesNotMatch(renderState(null, true), /<button/)
  assert.match(renderState({ status: 'error' }), /行情加载失败.*重试/)
  assert.match(renderState({ status: 'notFound' }), /交易对不存在或未启用/)
  assert.match(renderState({ status: 'ready', data: [] }), /EMPTY/)
  assert.equal(renderState({ status: 'ready', data: [1] }), 'DATA 1')
  const unconfigured = renderState({ status: 'unconfigured' })
  assert.match(unconfigured, /行情服务未启用/)
  assert.doesNotMatch(unconfigured, /<button/)
})

test('a retry is busy and disabled, while a refresh keeps the previous data', () => {
  assert.match(renderState({ status: 'error' }, true), /行情加载中.*<button[^>]*disabled/)
  assert.equal(renderState({ status: 'ready', data: [1] }, true), 'DATA 1')
})

test('rows show unknown values and tokens without a design icon without inventing data', () => {
  const unknown = { ...pair, code: 'BTC-USDT', base: 'BTC', price: null, change: null, changePercent: null, updatedAt: null }
  const html = render(MarketList, { label: '市场', pairs: [pair, unknown], hasPair: true, onOpen() {} })
  assert.match(html, /token-letter[^>]*>A</)
  assert.match(html, /1,234\.50/)
  assert.match(html, /下跌 <\/span>0\.12%/)
  assert.match(html, /token-btc/)
  assert.match(html, /未知/)
  assert.doesNotMatch(html, /NaN|null|undefined/)
})

test('the chart draws finite shapes, including a flat price, and describes itself in text', () => {
  const window = { from: 941, to: 1000 }
  const candle = (time, open, high, low, close) => ({ time, open, high, low, close })
  const html = render(PriceChart, { window, candles: [candle(941, '2', '3', '1', '2.5'), candle(1000, '2.5', '2.5', '1.5', '1.5')] })
  assert.equal(html.match(/<rect/g).length, 2)
  assert.match(html, /class="up".*class="down"/)
  assert.match(html, /aria-label="K 线走势，[^"]*区间最高 3，最低 1，最新收盘 1\.5"/)
  const flat = render(PriceChart, { window, candles: [candle(950, '2', '2', '2', '2')] })
  for (const markup of [html, flat]) assert.doesNotMatch(markup, /NaN|Infinity/)
})

test('market, list and pair pages start in the loading state without sample prices', () => {
  const navigation = { screen: { kind: 'pairs' }, push() {}, back() {}, tab() {} }
  for (const screen of [createElement(MarketScreen), createElement(PairsScreen), createElement(PairScreen, { code: 'BTC-USDT' })]) {
    const html = renderToStaticMarkup(createElement(NavContext, { value: navigation }, screen))
    assert.match(html, /行情加载中/)
    assert.equal(html.match(/<h1/g).length, 1)
    assert.doesNotMatch(html, /106|68,430/)
  }
})
