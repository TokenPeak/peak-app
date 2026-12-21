import { assets } from './assets.ts'
import type { MarketPair } from '../api/marketApi.ts'

// 设计提供的币种图标和名称。行情接口只返回代码；没有登记的币种不补造图标和名称。
const tokens = new Map<string, { icon: string; name?: string }>([
  ['SOL', { icon: assets.tokenSol, name: 'Solana' }],
  ['BTC', { icon: assets.tokenBtc, name: 'Bitcoin' }],
  ['ETH', { icon: assets.tokenEth, name: 'Ethereum' }],
  // TON 链的原生币。原型误写为 TON / Toncoin，项目负责人 2026-12-22 更正为 GRAM；图标用 Figma 的 Token / GRAM。
  ['GRAM', { icon: assets.tokenGram, name: 'Gram' }],
  ['XRP', { icon: assets.tokenXrp, name: 'XRP Ledger' }],
  ['BNB', { icon: assets.tokenBnb, name: 'BNB Chain' }],
  ['USDT', { icon: assets.tokenUsdt, name: 'Tether' }],
  // Figma 补齐的行情币种（106:943）只有代码，没有全名。
  ['DOGE', { icon: assets.tokenDoge }],
  ['ADA', { icon: assets.tokenAda }],
  ['TRX', { icon: assets.tokenTrx }],
  ['AVAX', { icon: assets.tokenAvax }],
  ['LINK', { icon: assets.tokenLink }],
  ['DOT', { icon: assets.tokenDot }],
  ['LTC', { icon: assets.tokenLtc }],
  ['BCH', { icon: assets.tokenBch }],
  ['SUI', { icon: assets.tokenSui }],
  ['NEAR', { icon: assets.tokenNear }],
  ['APT', { icon: assets.tokenApt }],
  ['ARB', { icon: assets.tokenArb }],
  ['OP', { icon: assets.tokenOp }],
  ['ATOM', { icon: assets.tokenAtom }],
  ['UNI', { icon: assets.tokenUni }],
  ['AAVE', { icon: assets.tokenAave }],
  ['FIL', { icon: assets.tokenFil }],
  ['ICP', { icon: assets.tokenIcp }],
  ['ETC', { icon: assets.tokenEtc }],
  ['XLM', { icon: assets.tokenXlm }],
  ['HBAR', { icon: assets.tokenHbar }],
  ['INJ', { icon: assets.tokenInj }],
  ['TIA', { icon: assets.tokenTia }],
  ['SEI', { icon: assets.tokenSei }],
  ['WLD', { icon: assets.tokenWld }],
  ['HYPE', { icon: assets.tokenHype }],
  ['ENA', { icon: assets.tokenEna }],
  ['ONDO', { icon: assets.tokenOndo }],
  ['TAO', { icon: assets.tokenTao }],
  ['RENDER', { icon: assets.tokenRender }],
  ['ALGO', { icon: assets.tokenAlgo }],
  ['LDO', { icon: assets.tokenLdo }],
  ['JUP', { icon: assets.tokenJup }],
  ['WIF', { icon: assets.tokenWif }],
  ['POL', { icon: assets.tokenPol }],
  ['FET', { icon: assets.tokenFet }],
])

export function getToken(symbol: string) {
  return tokens.get(symbol)
}

/** 列表要显示的币种：先是设计稿里的，再按接口顺序补上其余有图标的 USDT 交易对。 */
export function getListedBases(designed: string[], pairs: MarketPair[]) {
  const offered = pairs.filter((pair) => pair.quote === 'USDT' && tokens.has(pair.base)).map((pair) => pair.base)
  return [...new Set([...designed, ...offered])]
}
