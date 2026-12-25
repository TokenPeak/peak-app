import assert from 'node:assert/strict'
import test, { mock } from 'node:test'

const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key),
}
globalThis.document = { hidden: false, documentElement: {}, addEventListener(_type, listener) { this.onVisible = listener } }

const rate = (name, unit, value, type = 'fiat') => ({ name, unit, value, type })
// Per 1 BTC, like the service.
const rates = {
  btc: rate('Bitcoin', 'BTC', 1, 'crypto'), usd: rate('US Dollar', '$', 50_000), cny: rate('Chinese Yuan', '¥', 335_000),
  jpy: rate('Japanese Yen', '¥', 8_000_000), vnd: rate('Vietnamese đồng', '₫', 1_300_000_000), inr: rate('Indian Rupee', '₹', 4_650_000),
  chf: rate('Swiss Franc', 'Fr.', 43_000), lbp: rate('Lebanese Pound', 'ل.ل', 4_478_000_000), xau: rate('Gold - Troy Ounce', 'XAU', 12.5, 'commodity'),
}
let answer = () => new Response(JSON.stringify({ rates }))
const requests = []
globalThis.fetch = async (request) => {
  requests.push(request)
  return answer()
}

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_798_000_000_000 })
const { loadCurrencies, parseCurrency } = await import('../src/api/ratesApi.ts')
const { currentCurrency, getCurrencyName, requestCurrencies, setCurrency, startCurrency } = await import('../src/currency.ts')
const { formatDelta, formatLatest, formatUsd, getChartTarget } = await import('../src/market.ts')
const { setLanguage } = await import('../src/language.ts')

const minute = 60_000
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)) }
const pass = async (ms) => { mock.timers.tick(ms); await settle() }
const load = async (code) => (await loadCurrencies(new AbortController().signal)).find((currency) => currency.code === code)
const use = async (code) => setCurrency(await load(code))

test('the list holds everything CoinGecko returns and nothing that cannot be shown', async () => {
  const list = await loadCurrencies(new AbortController().signal)
  assert.deepEqual(list.map(({ code }) => code), Object.keys(rates))
  assert.deepEqual(list[2], { code: 'cny', name: 'Chinese Yuan', unit: '¥', isFiat: true, rate: 6.7 })
  const [request] = requests
  assert.equal(request.url, 'https://api.coingecko.com/api/v3/exchange_rates')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.headers.get('authorization'), null)

  const broken = {
    aaa: rate('', '¥', 1), bbb: rate('Zero', '¥', 0), ccc: rate('Negative', '¥', -1), ddd: rate('Text', '¥', 'x'), eee: null,
    fff: rate('Unit', 'far too long', 1), '<b>': rate('Code', '¥', 1), ggg: { value: 1 },
  }
  answer = () => new Response(JSON.stringify({ rates: { ...broken, usd: rates.usd } }))
  assert.deepEqual((await loadCurrencies(new AbortController().signal)).map(({ code }) => code), ['usd'])
  const withoutUsd = { ...rates, usd: undefined }
  for (const body of [{ rates: withoutUsd }, { rates: { ...rates, usd: rate('US Dollar', '$', 0) } }, { rates: [] }, {}, null]) {
    answer = () => new Response(JSON.stringify(body))
    assert.equal(await loadCurrencies(new AbortController().signal), null)
  }
  answer = () => new Response('{}', { status: 429 })
  assert.equal(await loadCurrencies(new AbortController().signal), null)
  answer = () => new Response(JSON.stringify({ rates }))
  assert.equal(parseCurrency({ code: 'cny', name: 'Chinese Yuan', unit: '¥', isFiat: true, rate: Infinity }), null)
})

test('US dollar prices stay as the service sent them', () => {
  assert.equal(currentCurrency().code, 'usd')
  assert.equal(formatUsd('87000.120'), '$87,000.120')
  assert.equal(formatDelta('-12.3400'), '-$12.3400')
  assert.equal(formatLatest('1234567.89', -1), '$1.234568M')
})

test('prices, changes and symbols follow the currency', async () => {
  const shown = {
    cny: ['¥582,900.80', '¥8.2712', '-¥82.68', '¥0.00'],
    jpy: ['¥13,920,019', '¥197.52', '-¥1,974', '¥0'],
    inr: ['₹8,091,011.16', '₹114.809', '-₹1,147.62', '₹0.00'],
    // Letters keep a space, and a number with its own dots stays readable.
    chf: ['Fr.\u00a074,820.10', 'Fr.\u00a01.0617', '-Fr.\u00a010.61', 'Fr.\u00a00.00'],
    btc: ['BTC\u00a01.7400024', 'BTC\u00a00.000024690', '-BTC\u00a00.0002468', 'BTC\u00a00.0000000'],
    xau: ['XAU\u00a021.750030', 'XAU\u00a00.00030863', '-XAU\u00a00.003085', 'XAU\u00a00.000000'],
    // From one billion up in millions; right-to-left symbols would turn the digits around, so the code stands in.
    vnd: ['₫2,262.00M', '₫32,097', '-₫320,840', '₫0'],
    lbp: ['LBP\u00a07,791.73M', 'LBP\u00a0110,562', '-LBP\u00a01,105,170', 'LBP\u00a00'],
  }
  for (const [code, texts] of Object.entries(shown)) {
    await use(code)
    assert.deepEqual([formatUsd('87000.12'), formatUsd('1.2345'), formatDelta('-12.34'), formatUsd('0.00')], texts, code)
    assert.equal(formatUsd(null), '--')
    assert.equal(formatDelta(null), '--')
  }
})

test('chart ticks are round in the shown currency while the coordinates stay in US dollars', async () => {
  const candles = [87000.12, 87021.12].map((price, time) => ({ time, open: `${price}`, high: `${price}`, low: `${price}`, close: `${price}` }))
  await use('jpy')
  const { rate } = currentCurrency()
  const { yTicks, middle, height, digits } = getChartTarget(candles, 60, 87000, true, rate)
  assert.deepEqual(yTicks.map(({ label }) => label), ['¥13.924M', '¥13.923M', '¥13.922M', '¥13.921M', '¥13.920M'])
  yTicks.forEach(({ value, label }) => assert.ok(Math.abs(value * rate - Number(label.slice(1, -1)) * 1e6) < 1e-3))
  assert.ok(middle - height / 2 <= 87000 && middle + height / 2 >= 87021.12)
  assert.equal(formatLatest('87021.12', digits), '¥13.9234M')
  await use('cny')
  assert.deepEqual(getChartTarget(candles, 60, 87000, true, 6.7).yTicks.map(({ label }) => label),
    ['¥583,100', '¥583,050', '¥583,000', '¥582,950', '¥582,900'])
  // Around a centered target the grid keeps its place and the labels are rounded to the shown currency.
  const centered = getChartTarget(candles, 60, 87000, false, 6.7)
  assert.equal(centered.middle, 87000)
  assert.deepEqual(centered.yTicks.map(({ label }) => label), ['¥583,075', '¥582,987', '¥582,813', '¥582,725'])
})

test('names follow the language, and coins keep their own', async () => {
  const names = async () => [getCurrencyName(await load('cny')), getCurrencyName(await load('xau')), getCurrencyName(await load('btc'))]
  setLanguage('en')
  assert.deepEqual(await names(), ['Chinese Yuan', 'Gold', 'Bitcoin'])
  setLanguage('zh-CN')
  assert.deepEqual(await names(), ['人民币', '黄金', 'Bitcoin'])
})

test('US dollars need no rate, another currency refreshes every 5 minutes on a visible page only', async () => {
  await use('usd')
  await pass(60 * minute)
  requests.length = 0
  startCurrency()
  await pass(60 * minute)
  assert.equal(requests.length, 0)
  assert.equal(storage.has('peak.currency'), false)

  requestCurrencies()
  await settle()
  await use('cny')
  requests.length = 0
  await pass(4 * minute)
  assert.equal(requests.length, 0)
  await pass(minute)
  assert.equal(requests.length, 1)
  globalThis.document.hidden = true
  await pass(30 * minute)
  assert.equal(requests.length, 1)
  globalThis.document.hidden = false
  globalThis.document.onVisible()
  await settle()
  assert.equal(requests.length, 2)
})

test('a failed refresh keeps the last rate for an hour, then shows US dollars until a rate arrives', async () => {
  answer = () => new Response('{}', { status: 429 })
  requests.length = 0
  await pass(5 * minute)
  assert.equal(requests.length, 1)
  assert.equal(formatUsd('1.00'), '¥6.70')
  // 1, 2, 4, 8, then every 16 minutes.
  for (const wait of [1, 2, 4, 8, 16]) await pass(wait * minute)
  assert.equal(requests.length, 6)
  assert.equal(currentCurrency().code, 'cny')
  for (let i = 0; i < 2; i++) await pass(16 * minute)
  assert.equal(formatUsd('1.00'), '$1.00')
  // The choice stays saved and returns with the next rate.
  assert.equal(JSON.parse(storage.get('peak.currency')).code, 'cny')
  answer = () => new Response(JSON.stringify({ rates }))
  await pass(16 * minute)
  assert.equal(formatUsd('1.00'), '¥6.70')
})

test('a reload starts with the saved currency and rate, and ignores a damaged record', async () => {
  const restart = async (saved) => {
    if (saved !== undefined) storage.set('peak.currency', saved)
    const fresh = await import('../src/currency.ts?' + Math.random())
    fresh.startCurrency()
    const { code } = fresh.currentCurrency()
    globalThis.document.hidden = true
    await settle()
    globalThis.document.hidden = false
    return code
  }
  assert.equal(await restart(), 'cny')
  for (const saved of ['{', 'null', '{"code":"cny"}', '{"code":"cny","name":"Yuan","unit":"¥","isFiat":true,"rate":0}']) {
    assert.equal(await restart(saved), 'usd', saved)
  }
  await use('usd')
  assert.equal(storage.has('peak.currency'), false)
})
