import { assets } from './assets.ts'

// 设计提供的币种图标和名称。行情接口只返回代码；没有登记的币种不补造图标和名称。
const tokens = new Map<string, { icon: string; name: string }>([
  ['SOL', { icon: assets.tokenSol, name: 'Solana' }],
  ['BTC', { icon: assets.tokenBtc, name: 'Bitcoin' }],
  ['ETH', { icon: assets.tokenEth, name: 'Ethereum' }],
  // TON 链的原生币。原型误写为 TON / Toncoin，项目负责人 2026-12-22 更正为 GRAM，图标不变。
  ['GRAM', { icon: assets.tokenTon, name: 'Gram' }],
  ['XRP', { icon: assets.tokenXrp, name: 'XRP Ledger' }],
  ['BNB', { icon: assets.tokenBnb, name: 'BNB Chain' }],
  ['USDT', { icon: assets.tokenUsdt, name: 'Tether' }],
])

export function getToken(symbol: string) {
  return tokens.get(symbol)
}
