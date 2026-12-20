import { assets } from './assets.ts'

// 设计提供的币种图标和名称。行情接口只返回代码；没有登记的币种用首字母代替，不补造名称。
const tokens = new Map<string, { icon: string; name: string }>([
  ['SOL', { icon: assets.tokenSol, name: 'Solana' }],
  ['BTC', { icon: assets.tokenBtc, name: 'Bitcoin' }],
  ['ETH', { icon: assets.tokenEth, name: 'Ethereum' }],
  ['TON', { icon: assets.tokenTon, name: 'Toncoin' }],
  ['XRP', { icon: assets.tokenXrp, name: 'XRP Ledger' }],
  ['BNB', { icon: assets.tokenBnb, name: 'BNB Chain' }],
  ['USDT', { icon: assets.tokenUsdt, name: 'Tether' }],
])

export function getToken(symbol: string) {
  return tokens.get(symbol)
}
