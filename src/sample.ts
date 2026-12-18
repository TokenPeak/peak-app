import type { Base, Side } from './ui/chrome.tsx'

// 静态示例数据，取自 Figma Peak App 画板。不是实时行情，也不是真实用户的余额、地址或订单。
// 接入真实数据时删除对应的 sample* 回退。

export type Quote = {
  base: Base
  symbol: string
  name: string
  price: string
  change: string
  side: Side
}

export const sampleQuotes: Record<Base, Quote> = {
  sol: { base: 'sol', symbol: 'SOL', name: 'Solana', price: '106.00', change: '6.00%', side: 'up' },
  btc: { base: 'btc', symbol: 'BTC', name: 'Bitcoin', price: '68,430.20', change: '0.84%', side: 'up' },
  eth: { base: 'eth', symbol: 'ETH', name: 'Ethereum', price: '3,487.60', change: '1.26%', side: 'down' },
  ton: { base: 'ton', symbol: 'TON', name: 'Toncoin', price: '3.524', change: '1.12%', side: 'up' },
  xrp: { base: 'xrp', symbol: 'XRP', name: 'XRP Ledger', price: '1.428', change: '0.61%', side: 'down' },
  bnb: { base: 'bnb', symbol: 'BNB', name: 'BNB Chain', price: '614.38', change: '0.48%', side: 'up' },
}

/** 可用余额（USDT，2 位小数字符串）。 */
export const sampleBalance = '320.00'

/** 付款与退款地址（TON），分两行展示；复制或提交时须使用完整原值。 */
export const sampleAddress = ['UQBu37cWjtxvU4c6FJq7pMFk', '3Xb92NbAeDcYf9aK8Brw0LqT']

/** 新收款地址（TON）。 */
export const samplePayoutAddress = ['UQD2sK8fXvH4cY1p3rB7gMxD', '92kQeFtw8NBQj9V5aT7h3JcK']
