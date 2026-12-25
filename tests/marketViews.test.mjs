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
      const names = { null: 'side', false: 'isChoosingPair' }
      const stepped = source.replace(/useState\((null|false|["']amount["'])\)/g, (_, initial) => `useState(globalThis.testSheet?.${names[initial] ?? 'step'} ?? ${initial})`)
      assert.equal(stepped.split('testSheet').length, 4)
      return { ...loaded, source: stepped }
    }
    if (url.endsWith('/src/network.ts')) {
      // Node has no VITE_TON_NETWORK and no wallet: tests set both, and the real network check still decides.
      const loaded = next(url, context)
      const source = String(loaded.source)
      const state = 'getWalletNetworkState(targetNetwork, wallet && { chain: wallet.account.chain, address }, rejected)'
      assert.equal(source.split(state).length, 2)
      return { ...loaded, source: source.replace(state,
        'getWalletNetworkState(globalThis.testWallet?.target ?? targetNetwork, globalThis.testWallet ?? null, rejected)') }
    }
    if (!url.endsWith('/src/useMarket.ts')) return next(url, context)
    return { shortCircuit: true, format: 'module', source: `
      export const useRankedPairs = () => {
        const { result } = globalThis.testMarket.pairs
        return { result, pairs: result?.status === 'ready' ? result.data : [], isWaiting: !result }
      }
      export const useRoundMarket = (code, isEnabled) => globalThis.testMarket.round(code, isEnabled)
      export const usePair = () => {}
      export const useCandles = () => {}
      export const useSampleTarget = () => null
    ` }
  },
})
after(() => {
  hooks.deregister()
  unloadComponents()
  delete globalThis.document
  delete globalThis.testMarket
  delete globalThis.testSheet
  delete globalThis.localStorage
  delete globalThis.testWallet
  delete globalThis.peakVersionLabel
})
globalThis.peakVersionLabel = 'offline'
let stored = {}
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, writable: true,
  value: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value }, removeItem: (key) => { delete stored[key] } },
})
const { NavContext } = await import('../src/nav.tsx')
const { MarketScreen } = await import('../src/screens/MarketScreen.tsx')
const { MeScreen } = await import('../src/screens/MeScreen.tsx')
const { PairsScreen } = await import('../src/screens/PairsScreen.tsx')
const { RoundScreen } = await import('../src/screens/RoundScreen.tsx')
const { RoundChart } = await import('../src/ui/RoundChart.tsx')
const { readRecentPairs, saveRecentPair } = await import('../src/recentPairs.ts')
const { clearAssetView, readAssetView, saveAssetView } = await import('../src/assetView.ts')
const { candlePeriods, chartRanges } = await import('../src/market.ts')

const updatedAt = 1_700_003_600 // 200 s into its 5-minute round
const btc = {
  code: 'BTC-USDT', base: 'BTC', quote: 'USDT', price: '46377.00', change: '-599.00', changePercent: '-1.2751',
  high: '46984.00', low: '46331.00', updatedAt,
}
const eth = { ...btc, code: 'ETH-USDT', base: 'ETH', price: '1548.90', change: '0.40', changePercent: '0.0258' }
const gram = { ...btc, code: 'GRAM-USDT', base: 'GRAM', price: null, change: null, changePercent: null, updatedAt: null }
const unlisted = { ...btc, code: 'ZZZ-USDT', base: 'ZZZ' }
const ready = (data) => ({ result: { status: 'ready', data } })
// Failure, unconfigured and empty lists must all look like the original page without values.
const withoutData = [{ result: { status: 'error' } }, { result: { status: 'unconfigured' } }, ready([])]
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
      return {
        selected: pair, data: undefined, candles: [], now: updatedAt, shown: chartRanges[0], range: chartRanges[0], ranges: chartRanges, status: 'failed', isLoading: false,
        setRange: (range) => events.push(range), setRanges: (ranges) => events.push(ranges), ...round,
      }
    },
  }
}
// A ticker reads its full text to screen readers and draws one cell per character; checks read the text.
const ticker = /<span class="ticker fit" style="--chars:[\d.]+"><span class="sr-only">([^<]*)<\/span><span class="ticker-digits" aria-hidden="true">((?:<span class="ticker-cell"><span>[^<]<\/span><\/span>)*)<\/span><\/span>/g
function render(component, props) {
  buttons.length = 0
  events = []
  const navigation = { screen: { kind: 'tab', tab: 'market' }, back() {}, push: (next) => events.push(next), tab: (next) => events.push(next) }
  const html = renderToStaticMarkup(createElement(NavContext, { value: navigation }, createElement(component, props)))
  return html.replace(ticker, (_, text, cells) => {
    assert.equal(cells.replace(/<[^>]+>/g, ''), text)
    return text
  })
}
function click(match) {
  const matches = buttons.filter((props) => match(props))
  assert.ok(matches.length, 'button not found')
  events = []
  matches.forEach((props) => props.onClick())
  return events
}
const byClass = (name) => (props) => props.className === name
const getRows = (html) => [...html.matchAll(/class="market-row".*?<b>(.*?)<\/b><small>(.*?)<\/small>.*?<b>(.*?)<\/b>.*?<small class="tone-(\w+)">(.*?)<\/small>/g)]
  .map((row) => row.slice(1).join('|').replace(/<[^>]+>/g, ''))
const down = 'down|↘ 24 小时下跌 1.28%'
const up = 'up|↗ 24 小时上涨 0.03%'
beforeEach(() => {
  stored = {}
  setMarket(ready([btc, eth, gram, unlisted]))
})

test('without a wallet the asset card offers to connect one, and the five original rows open their rounds', () => {
  const html = render(MarketScreen)
  assert.match(html, /<section class="summit" aria-busy="false" aria-label="我的资产，未连接钱包"><div class="summit-card"><button type="button" class="summit-connect"><img [^>]*>连接我的钱包<\/button>/)
  assert.doesNotMatch(html, /summit-price|summit-change/)
  assert.match(html, /class="summit-qr".*class="summit-mesh"/)
  assert.deepEqual(getRows(html), [`BTC|Bitcoin|$46,377.00|${down}`, `ETH|Ethereum|$1,548.90|${up}`, 'GRAM|Gram|--|muted|24 小时涨跌 --',
    'XRP|XRP Ledger|--|muted|--', 'BNB|BNB Chain|--|muted|--'])
  assert.equal(buttons.filter(byClass('summit')).length, 0)
  // Rows without quotes are static, as on the pair list.
  assert.deepEqual(click(byClass('market-row')), [btc, eth, gram].map((pair) => ({ kind: 'round', phase: 'open', pair })))
  assert.deepEqual(click(byClass('link')), [{ kind: 'pairs' }])
})

test('the connection button stays gray without a result and explains itself in a popup with one button', (t) => {
  const html = render(MarketScreen)
  assert.match(html, /<div class="top-actions"><button[^>]*aria-label="网络状态：未知"[^>]*><span><img class="signal-unknown" src="icon-signal-stable.svg"[^>]*><\/span><\/button><button[^>]*aria-label="活动"/)
  const popups = []
  globalThis.window = { alert: (text) => popups.push(text) }
  t.after(() => delete globalThis.window)
  const explain = () => click((props) => props['aria-label'] === '网络状态：未知')
  explain()
  assert.match(popups[0], /^网络状态：未知\n\n.*绿色：稳定\n黄色：不稳定.*\n红色：极差/s)
  globalThis.window.Telegram = { WebApp: { platform: 'ios', isVersionAtLeast: () => true, showPopup: (params) => popups.push(params) } }
  explain()
  assert.equal(popups.length, 2)
  const { title, message, buttons: actions } = popups[1]
  assert.deepEqual(actions, [{ text: '我已知晓' }])
  assert.ok(title.length <= 64 && message.length <= 256, 'the limits of Telegram popups')
  // Telegram throws while another popup is open.
  globalThis.window.Telegram.WebApp.showPopup = () => { throw new Error('synthetic') }
  explain()
})

test('the testnet tag shows on the address chips and the asset card, and never on mainnet', () => {
  const address = 'sample-wallet-address'
  const tag = (network, label) => `<span class="network-tag ${network}">${label}</span>`
  const chip = (network, label) => new RegExp(`class="address-chip" aria-label="[^"]*${address}，TON ${label}">.*?samp…ress</span>${tag(network, label)}`)
  const cardTag = `<span class="summit-network">${tag('testnet', '测试网')}</span>`
  const show = (target, chain) => {
    globalThis.testWallet = { target, chain, address }
    try {
      return [render(MarketScreen), render(MeScreen, { onLogout: async () => 'ok' })]
    } finally {
      delete globalThis.testWallet
    }
  }

  const [testHome, testProfile] = show('testnet', '-3')
  assert.match(testHome, chip('testnet', '测试网'))
  assert.match(testProfile, chip('testnet', '测试网'))
  assert.ok(testHome.includes(cardTag))
  // Static rendering requests no balances, so the card is still loading and shows no value.
  assert.match(testHome, /class="summit" aria-busy="true" aria-label="我的资产，加载中">.*class="summit-price"><span class="skeleton" aria-hidden="true">/)
  assert.doesNotMatch(testHome, /summit-connect/)

  // Mainnet keeps its own label on the chips; the card has no tag.
  const [mainHome, mainProfile] = show('mainnet', '-239')
  for (const html of [mainHome, mainProfile]) {
    assert.match(html, chip('mainnet', '主网'))
    assert.ok(!html.includes('测试网'))
  }
  assert.ok(!mainHome.includes('summit-network'))

  // A wallet on the other network, or no wallet, shows neither an address nor a tag.
  for (const [home, profile] of [show('mainnet', '-3'), show('testnet', '-239'), [render(MarketScreen), render(MeScreen, { onLogout: async () => 'ok' })]]) {
    for (const html of [home, profile]) assert.ok(!html.includes('network-tag') && !html.includes(address))
  }
})

test('without data both lists keep the original rows and add no status, retry or sample value', () => {
  for (const state of withoutData) {
    setMarket(state)
    const home = render(MarketScreen)
    assert.equal(getRows(home).length, 5)
    assert.equal(buttons.filter(byClass('market-row')).length, 0)
    const pairs = render(PairsScreen)
    assert.equal(getRows(pairs).length, 6)
    assert.equal(buttons.filter(byClass('market-row')).length, 0)
    for (const html of [home, pairs]) {
      assert.doesNotMatch(html, addedStates)
      assert.doesNotMatch(html, /\$|%|>[\d,]+\.\d+<|skeleton/)
    }
  }
})

test('the first load shows placeholder bars that screen readers skip, in the final number of rows', () => {
  setMarket({ result: null }, { isLoading: true, range: null, shown: null, status: 'loading' })
  for (const [screen, known] of [[MarketScreen, 5], [PairsScreen, 6]]) {
    const html = render(screen)
    assert.equal(html.match(/class="market-row"/g).length, 10)
    assert.equal(html.match(/<div aria-hidden="true"><div class="list-divider[^"]*"><\/div><div class="market-row">/g).length, 10 - known)
    assert.match(html, /class="card list" aria-label="[^"]*" aria-busy="true"><span class="sr-only"><span role="status" aria-atomic="true">行情加载中</)
    assert.equal(buttons.filter(byClass('market-row')).length, 0)
  }
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  // Every sample text inside a bar is hidden from screen readers and transparent.
  const visible = html.replace(/<span class="skeleton"[^>]*aria-hidden="true">[^<]*<\/span>/g, '')
  assert.notEqual(visible, html)
  assert.doesNotMatch(visible, /\$|\d\.\d|chart-line|class="chart-y"><i><\/i>--/)
  assert.match(visible, /行情加载中/)
  assert.equal(buttons.filter((props) => props['aria-pressed']).length, 0, 'no range is chosen yet')
})

test('choosing a pair with quotes opens the original round page for that pair', () => {
  const html = render(PairsScreen)
  // Nothing was viewed yet: no heading and no placeholder.
  assert.doesNotMatch(html, /最近浏览|class="recent/)
  assert.match(html, /class="section-note">本轮涨跌</)
  // Offered pairs keep the ranked order; the design's other pairs follow without values.
  assert.deepEqual(getRows(html), [`BTC / USDT|Bitcoin|$46,377.00|${down}`, `ETH / USDT|Ethereum|$1,548.90|${up}`,
    'GRAM / USDT|Gram|--|muted|24 小时涨跌 --', 'SOL / USDT|Solana|--|muted|--', 'BNB / USDT|BNB Chain|--|muted|--', 'XRP / USDT|XRP Ledger|--|muted|--'])
  // Rows without quotes are static, like the original rows that could not be opened.
  assert.deepEqual(click(byClass('market-row')), [btc, eth, gram].map((pair) => ({ kind: 'round', phase: 'open', pair })))
})

const toRecent = ({ code, base, quote }) => ({ code, base, quote })

test('the asset card remembers its view for the same wallet only', () => {
  stored = {}
  assert.equal(readAssetView('0:a'), 'hidden')
  for (const view of ['shown', 'exact', 'hidden', 'shown']) {
    saveAssetView('0:a', view)
    assert.equal(readAssetView('0:a'), view)
  }
  // Another wallet starts hidden, and switching back does not bring the old view back.
  assert.equal(readAssetView('0:b'), 'hidden')
  assert.equal(readAssetView('0:a'), 'hidden')
  saveAssetView('0:a', 'exact')
  clearAssetView()
  assert.deepEqual([readAssetView('0:a'), stored], ['hidden', {}])
  for (const value of ['{', 'null', '[]', '"shown"', '{"view":"shown"}', '{"address":"0:a","view":"all"}']) {
    stored = { 'peak.assets': value }
    assert.equal(readAssetView('0:a'), 'hidden', value)
  }
})

test('recently viewed pairs come only from valid records of this browser, newest first', () => {
  for (const pair of [btc, eth, gram, btc]) saveRecentPair(pair)
  assert.deepEqual(JSON.parse(stored['peak.recent']), [btc, gram, eth].map(toRecent), 'no price is stored')
  const html = render(PairsScreen)
  assert.deepEqual([...html.matchAll(/class="recent-name">(.*?)<\/span>/g)].map((match) => match[1].replace(/<[^>]+>/g, '')),
    ['BTC/USDT', 'GRAM/USDT', 'ETH/USDT'])
  assert.deepEqual(click(byClass('recent')), [btc, gram, eth].map((pair) => ({ kind: 'round', phase: 'open', pair: toRecent(pair) })))
  for (const base of ['A', 'B', 'C']) saveRecentPair({ code: `${base}-USDT`, base, quote: 'USDT' })
  assert.deepEqual(readRecentPairs().map(({ base }) => base), ['C', 'B', 'A', 'BTC'])

  for (const value of ['', '{', 'null', '{"code":"BTC-USDT"}', '[null,1,"BTC-USDT",{}]',
    JSON.stringify([{ code: '../me', base: 'BTC', quote: 'USDT' }, { code: 'BTC-USDT', base: '<b>', quote: 'USDT' }])]) {
    stored = { 'peak.recent': value }
    assert.deepEqual(readRecentPairs(), [], value)
  }
  globalThis.localStorage.setItem = () => { throw new Error('storage disabled') }
  assert.doesNotThrow(() => saveRecentPair(btc))
})

test('the pair button of the open round opens the pair list in a sheet and a choice switches the round', (t) => {
  setMarket(ready([btc, eth, gram]), live)
  render(RoundScreen, { phase: 'open', pair: btc })
  assert.deepEqual(click(byClass('round-pair')), [], 'the button no longer leaves the round')
  globalThis.testSheet = { isChoosingPair: true }
  t.after(() => { globalThis.testSheet = undefined })
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  assert.match(html, /<dialog class="sheet pairs-sheet" aria-labelledby="pairs-title">.*<h2 id="pairs-title" tabindex="-1">选择交易对<\/h2>.*aria-label="关闭".*aria-label="搜索币种或名称".*<div class="pairs-list">.*全部市场/)
  assert.equal(getRows(html).length, 6)
  assert.deepEqual(click(byClass('market-row')), [btc, eth, gram].map((pair) => ({ kind: 'round', phase: 'open', pair })))
})

test('the open round shows live values in the original price and chart positions', () => {
  setMarket(ready([]), live)
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  assert.deepEqual(events[0], ['round', btc, true])
  assert.match(html, /class="price-now">\$46,377\.00</)
  assert.match(html, /aria-label="本轮价格走势示意图"/)
  assert.equal(html.match(/class="chart-y chart-tick"/g).length, 5)
  // Between two trades the line holds the last price and moves to the next one in the final 2 seconds.
  const points = html.match(/class="chart-line".*<path d="(M-59,[^"]+)".*class="chart-dot"/)[1].match(/-?[\d.]+,-?[\d.]+(?=C|$)/g)
  assert.deepEqual(points.map((point) => point.split(',')[0]), ['-59', '-42', '-40', '-2', '0'])
  assert.deepEqual([points[0].split(',')[1], points[2].split(',')[1]], [points[1].split(',')[1], points[3].split(',')[1]])
  // The hover line appears only under a pointer.
  assert.doesNotMatch(html, /chart-cross/)
  assert.equal(html.match(/class="chart-time tone-brand"[^>]*>\d\d:\d\d:\d\d</g).length, 1)
  const ranges = buttons.filter((props) => 'aria-pressed' in props)
  assert.deepEqual(ranges.map((props) => props['aria-pressed']), [true, false, false, false, false, false])
  ranges.forEach((props) => props.onClick())
  assert.deepEqual(events.slice(1), chartRanges)
  assert.match(html, /目标价<span class="summary-countdown" aria-hidden="true">.*?\d\d:\d\d<\/span><\/span><b>未知<\/b>/)
  // The fixed header holds a second copy of the price and its change for scrolling. Screen readers skip it.
  const copy = html.match(/<header class="round-head">.*<span class="round-quote" aria-hidden="true"><b>(.*?)<\/b><small>(.*?)<\/small><\/span><\/div><\/header>/)
  assert.equal(copy[1], '$46,377.00')
  assert.ok(html.includes(`<p class="price-change sm">${copy[2]}</p>`))
  assert.doesNotMatch(html, /SOL|104\.80|\$100\.00|NaN|Infinity/)
  assert.deepEqual(click((props) => props['aria-label'] === '返回'), ['market'])
})

test('the candlestick chart offers its own periods, and the type button switches between the two sets', () => {
  const minute = candlePeriods[1]
  setMarket(ready([]), { ...live, range: minute, shown: minute, ranges: candlePeriods })
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  assert.match(html, /class="chart live candles"/)
  // The three synthetic seconds fall into two calendar minutes, and nothing is drawn before the first trade.
  assert.equal(html.match(/class="candle( down)?"/g).length, 2)
  assert.match(html, /class="chart-price-tag up"[^>]*>\$46,377\.00</)
  assert.doesNotMatch(html, /class="chart-(line|dot|tooltip)|label-opacity/)
  const periods = buttons.filter((props) => 'aria-pressed' in props)
  assert.deepEqual(periods.map(({ children }) => children), ['1秒', '1分钟', '5分钟', '15分钟', '1小时', '4小时', '1天'])
  assert.deepEqual(periods.map((props) => props['aria-pressed']), [false, true, false, false, false, false, false])
  assert.deepEqual(click((props) => props['aria-label'] === '切换为趋势图'), [chartRanges])

  setMarket(ready([]), { ...live, range: chartRanges[4], shown: chartRanges[4] })
  render(RoundScreen, { phase: 'open', pair: btc })
  assert.deepEqual(click((props) => props['aria-label'] === '切换为蜡烛图'), [candlePeriods])
})

test('the chart type button uses the icon of the current theme', (t) => {
  const { dataset } = globalThis.document.documentElement
  t.after(() => delete dataset.theme)
  for (const [theme, suffix] of [['light', ''], ['dark', '-dark']]) {
    dataset.theme = theme
    for (const [ranges, icon] of [[chartRanges, 'icon-candlestick'], [candlePeriods, 'icon-chart-line']]) {
      setMarket(ready([]), { ...live, range: ranges[0], shown: ranges[0], ranges })
      assert.ok(render(RoundScreen, { phase: 'open', pair: btc }).includes(`src="${icon}${suffix}.svg"`), `${theme} ${icon}`)
    }
  }
})

test('every candle period keeps the target price inside the chart and gives the candles the rest', () => {
  const second = (time, open, close) => ({ time: from + time, open, close, high: String(Math.max(open, close)), low: String(Math.min(open, close)) })
  const seconds = [second(0, '46370.00', '46390.00'), second(1, '46390.00', '46390.00'), second(2, '46390.00', '46377.00')]
  const draw = (range, targetPrice) => renderToStaticMarkup(createElement(RoundChart, { candles: seconds, now: from + 2, range, targetPrice, onPoint() {} }))
  const getHeights = (html) => [...html.matchAll(/--body-height:([\d.]+)px/g)].map((match) => Number(match[1]))
  const getTag = (html) => Math.round(html.match(/class="chart-tag" style="opacity:(?:1|0\.9999\d*);transform:translateY\((-?[\d.]+)px\)/)[1] * 100) / 100
  const near = draw(candlePeriods[0], '46380.00')
  const far = draw(candlePeriods[0], '46423.00')
  assert.ok(getHeights(near)[0] > 145.2 / 3)
  // A centered target, as in the price line, would leave the candles half of this height.
  assert.ok(getHeights(far)[0] >= 145.2 / 5 - 0.01)
  assert.equal(getHeights(far)[1], 2, 'a second without a price change stays a thin mark')
  for (const range of candlePeriods.slice(0, 2)) {
    for (const price of ['46300.00', '46380.00', '46423.00']) {
      const html = draw(range, price)
      assert.ok(getTag(html) >= 0 && getTag(html) <= 145.2, `${range.label} ${price}`)
      // The dashed line and its tag share one position.
      assert.equal(html.match(/class="chart-target" style="([^"]*)"/)[1], html.match(/class="chart-tag" style="([^"]*)"/)[1])
    }
  }
})

test('a range that could not be read says so and shows no line from another range', () => {
  setMarket(ready([]), { ...live, range: chartRanges.at(-1), shown: null, status: 'failed' })
  const html = render(RoundScreen, { phase: 'open', pair: btc })
  assert.match(html, /role="status">1天走势暂不可用，正在重新获取</)
  assert.match(html, /class="price-now">\$46,377\.00</)
  assert.doesNotMatch(html, /chart-line|chart-dot/)
})

// By the project owner's decision of 2026-12-22 the service change stands in for the round change of the original design.
test('the open round shows the service change in the original pill and stays muted dashes without it', () => {
  const pill = (tone, icon, text) => `<span class="${tone}">${icon ? `<span class="icon" style="width:12px;height:12px;background-color:var\\(--${icon}\\)[^"]*"></span>` : ''}<span class="sr-only">24 小时${text}</span>`
  const cases = [
    [btc, pill('pill down', 'down', '下跌 ') + '1\\.28%</span><span class="tone-down">-\\$599\\.00</span>'],
    [eth, pill('pill', 'up', '上涨 ') + '0\\.03%</span><span class="tone-up">\\+\\$0\\.40</span>'],
    [{ ...btc, change: '0.00', changePercent: '0.0000' }, pill('pill tone-muted', false, '持平 ') + '0\\.00%</span><span class="tone-muted">\\$0\\.00</span>'],
    [undefined, '<span class="pill tone-muted">--</span><span class="tone-muted">--</span>'],
  ]
  for (const [data, expected] of cases) {
    setMarket(ready([]), { ...live, data })
    assert.match(render(RoundScreen, { phase: 'open', pair: btc }), new RegExp(expected))
  }
})

test('values without a data source stay empty in their original fields', () => {
  setMarket(ready([]), live)
  // The countdown follows the clock: 200 seconds into a 5-minute round, 1:40 is left.
  const realNow = Date.now
  Date.now = () => updatedAt * 1000
  const samples = /01:50|500\.00|400\.00|80%|0x8a|EQC2|12:0\d|0\.20|119\.80|298\.00|320\.00|0\.04|UQBu|SOL|示例可用/
  const page = render(RoundScreen, { phase: 'open', pair: btc })
  assert.doesNotMatch(page, samples)
  assert.match(page, /距封盘<\/span>01:40/)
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
      if (step === 'amount') assert.match(sheet, />01:40 后封盘</)
    }
  }
  globalThis.testSheet = undefined
  Date.now = realNow
})

test('a round without data keeps the chart frame, the chosen pair and the order buttons', () => {
  for (const [pair, round] of [[undefined, {}], [btc, {}], [gram, { data: gram }], [btc, { data: btc }]]) {
    setMarket({ result: { status: 'error' } }, round)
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
