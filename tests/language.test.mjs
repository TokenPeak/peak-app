import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { loadComponents } from './helpers/tsx-loader.mjs'

let stored = {}
globalThis.document = { documentElement: { dataset: {} } }
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, writable: true,
  value: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value } },
})
globalThis.peakVersionLabel = 'v1.0.2-dev.gaaaaaaaaaaaa（测试）'
const unloadComponents = loadComponents()
// Static rendering has no market feed: the open round renders without quotes.
const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/src/useMarket.ts')) return next(url, context)
    return { shortCircuit: true, format: 'module', source: `
      import { chartRanges } from './market.ts'
      export const useRankedPairs = () => ({ result: undefined, pairs: [], isWaiting: false })
      export const useRoundMarket = (selected) => ({ selected, candles: [], now: 0, range: chartRanges[0], shown: chartRanges[0], ranges: chartRanges, status: 'failed', isLoading: false, setRange() {}, setRanges() {} })
      export const useSampleTarget = () => null
      export const usePair = () => ({})
      export const useCandles = () => ({})
    ` }
  },
})
after(() => {
  hooks.deregister()
  unloadComponents()
  delete globalThis.document
  delete globalThis.localStorage
  delete globalThis.peakVersionLabel
})

const { currentLanguage, languages, setLanguage, startLanguage, translate } = await import('../src/language.ts')
const { getLinks } = await import('../src/links.ts')
const { getNetworkNotice } = await import('../src/network.ts')
const { orderIds, roundPhases } = await import('../src/routes.ts')
const { NavContext } = await import('../src/nav.tsx')
const screen = async (name) => (await import(`../src/screens/${name}.tsx`))[name]

const chinese = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/
// The Chinese font draws these as wide as a Chinese character, which splits a word such as “Didn’t”.
const widePunctuation = /[‘’“”…—]/
const [source, ...translations] = languages
const placeholders = (text) => [...text.matchAll(/\{\w+\}/g)].map(([name]) => name).sort()

beforeEach(() => {
  stored = {}
  setLanguage('zh-CN')
  stored = {}
})

test('every language has the same keys and placeholders, and no Chinese is left over', () => {
  for (const { id, texts } of translations) {
    assert.deepEqual(Object.keys(texts), Object.keys(source.texts), `${id}: keys in the order of zh-CN.ts`)
    for (const [key, text] of Object.entries(texts)) {
      // A placeholder may repeat in one language only, such as {network} in the Chinese sentence.
      assert.deepEqual(new Set(placeholders(text)), new Set(placeholders(source.texts[key])), `${id}: ${key}`)
      assert.doesNotMatch(text, chinese, `${id}: ${key}`)
      assert.doesNotMatch(text, widePunctuation, `${id}: ${key}`)
      assert.ok(text.trim(), `${id}: ${key} is empty`)
    }
  }
})

test('texts live only in the language files, and every key is used', () => {
  const literals = new Set()
  // The names of the languages, and the labels the build writes into the version.
  const allowed = new Set([...languages.map(({ name }) => name), '（测试）', '（预览）', '（本地）'])
  const files = readdirSync('src', { recursive: true }).filter((file) => /\.tsx?$/.test(file) && !file.startsWith('locales'))
  assert.ok(files.includes('language.ts') && files.length > 40)
  for (const file of files) {
    const tree = ts.createSourceFile(file, readFileSync(`src/${file}`, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (node) => {
      const isText = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)
      if (isText) {
        literals.add(node.text)
        assert.ok(!chinese.test(node.text) || allowed.has(node.text), `${file}: move “${node.text.trim()}” to src/locales`)
      }
      ts.forEachChild(node, visit)
    }
    visit(tree)
  }
  assert.deepEqual(Object.keys(source.texts).filter((key) => !literals.has(key)), [])
})

test('popup texts fit the limits of Telegram in every language', () => {
  const titles = ['update.title', 'wallet.neededTitle', 'wallet.unusable', 'wallet.wrongNetwork', 'login.codeHelp']
  const messages = ['update.message', 'wallet.neededMessage', 'market.connectionHelp', 'network.invalidConfig']
  const buttons = ['update.accept', 'update.decline', 'common.connectWallet', 'common.reconnect', 'common.gotIt']
  for (const { id } of languages) {
    setLanguage(id)
    for (const key of [...titles, ...buttons]) assert.ok(translate(key).length <= 64, `${id}: ${key}`)
    for (const status of ['connectionStable', 'connectionUnstable', 'connectionPoor']) {
      assert.ok(translate('market.connection', { status: translate(`market.${status}`) }).length <= 64)
    }
    const help = ['login.codeHelpAddress', 'login.codeHelpSpam', 'login.codeHelpDelay', 'login.codeHelpResend'].map((key) => translate(key)).join('\n')
    const notices = ['mainnet', 'unknown'].flatMap((actual) => [true, false].map((isConnected) =>
      getNetworkNotice({ status: 'mismatch', target: 'testnet', actual, isConnected })))
    for (const text of [...messages.map((key) => translate(key)), help, ...notices]) {
      assert.ok(text.length <= 256, `${id}: ${text.length} characters: ${text}`)
      assert.doesNotMatch(text, /\{\w+\}/)
    }
  }
})

test('the first visit follows the preferred language, later visits the saved choice', () => {
  for (const [preferred, expected] of [['zh', 'zh-CN'], ['zh-hans', 'zh-CN'], ['zh-TW', 'zh-CN'], ['en-GB', 'en'], ['ru', 'en'], ['', 'en']]) {
    startLanguage(preferred)
    assert.equal(currentLanguage(), expected, preferred)
    assert.equal(globalThis.document.documentElement.lang, expected)
    assert.deepEqual(stored, {}, 'a detected language is not saved as a choice')
  }
  setLanguage('zh-CN')
  assert.deepEqual(stored, { 'peak.language': 'zh-CN' })
  startLanguage('en-US')
  assert.equal(currentLanguage(), 'zh-CN')

  stored = { 'peak.language': 'fr' }
  startLanguage('zh-CN')
  assert.equal(currentLanguage(), 'zh-CN', 'an unknown saved value counts as a first visit')

  const { getItem, setItem } = localStorage
  localStorage.getItem = localStorage.setItem = () => { throw new Error('blocked') }
  try {
    startLanguage('zh-CN')
    setLanguage('en')
    assert.equal(currentLanguage(), 'en', 'the choice still works without storage')
  } finally {
    Object.assign(localStorage, { getItem, setItem })
  }
})

test('the documentation opens in the current language', () => {
  assert.equal(getLinks('testnet').terms, 'https://docs.tokenpeak.online/zh-CN/docs/legal/terms')
  setLanguage('en')
  assert.equal(getLinks('testnet').terms, 'https://docs.tokenpeak.online/en/docs/legal/terms')
  assert.equal(getLinks('mainnet').website, 'https://tokenpeak.io')
})

test('every page renders without Chinese in English', async () => {
  const pages = [
    ...await Promise.all(['MarketScreen', 'OrdersScreen', 'ExploreScreen', 'PairsScreen', 'ConnectScreen', 'DraftScreen'].map(async (name) => [name, await screen(name), {}])),
    ['LoginScreen', await screen('LoginScreen'), { onStart() {} }],
    ['MemberAuthScreen', await screen('MemberAuthScreen'), { status: 'signedOut', session: {}, config: null }],
    ...await Promise.all(['ton', 'telegram'].map(async (method) => ['MeScreen', await screen('MeScreen'), { member: { nickname: '', method, account: '' }, onLogout() {} }])),
    ...await Promise.all(['learn', 'guide'].map(async (id) => ['ArticleScreen', await screen('ArticleScreen'), { id }])),
    ...await Promise.all(orderIds.map(async (id) => ['OrderScreen', await screen('OrderScreen'), { id }])),
    ...await Promise.all(roundPhases.map(async (phase) => ['RoundScreen', await screen('RoundScreen'), { phase }])),
  ]
  const navigation = { screen: { kind: 'tab', tab: 'market' }, push() {}, back() {}, tab() {} }
  const render = ([, component, props]) => renderToStaticMarkup(createElement(NavContext, { value: navigation }, createElement(component, props)))
  for (const page of pages) {
    setLanguage('zh-CN')
    assert.match(render(page), chinese, page[0])
    setLanguage('en')
    const html = render(page)
    const at = html.search(chinese)
    assert.equal(at, -1, `${page[0]} ${JSON.stringify(page[2])}: ${html.slice(Math.max(0, at - 80), at + 40)}`)
    assert.doesNotMatch(html, /\{\w+\}/, page[0])
  }
})
