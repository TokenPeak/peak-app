import { assets } from './assets.ts'
import type { MarketPair } from '../api/marketApi.ts'

// 设计提供的币种图标和名称。行情接口只返回代码；没有登记的币种不补造图标和名称。
const tokens = new Map<string, { icon: string; name: string }>([
  ['SOL', { icon: assets.tokenSol, name: 'Solana' }],
  ['BTC', { icon: assets.tokenBtc, name: 'Bitcoin' }],
  ['ETH', { icon: assets.tokenEth, name: 'Ethereum' }],
  // TON 链的原生币。原型误写为 TON / Toncoin，项目负责人 2026-12-22 更正为 GRAM；图标用 Figma 的 Token / GRAM。
  ['GRAM', { icon: assets.tokenGram, name: 'Gram' }],
  ['XRP', { icon: assets.tokenXrp, name: 'XRP Ledger' }],
  ['BNB', { icon: assets.tokenBnb, name: 'BNB Chain' }],
  ['USDT', { icon: assets.tokenUsdt, name: 'Tether' }],
  // Figma 补齐的行情币种（106:943）只有代码；全称取自 CoinGecko（2026-12-22），FET 的全称过长，用其简称 ASI Alliance。
  ['DOGE', { icon: assets.tokenDoge, name: 'Dogecoin' }],
  ['ADA', { icon: assets.tokenAda, name: 'Cardano' }],
  ['TRX', { icon: assets.tokenTrx, name: 'TRON' }],
  ['AVAX', { icon: assets.tokenAvax, name: 'Avalanche' }],
  ['LINK', { icon: assets.tokenLink, name: 'Chainlink' }],
  ['DOT', { icon: assets.tokenDot, name: 'Polkadot' }],
  ['LTC', { icon: assets.tokenLtc, name: 'Litecoin' }],
  ['BCH', { icon: assets.tokenBch, name: 'Bitcoin Cash' }],
  ['SUI', { icon: assets.tokenSui, name: 'Sui' }],
  ['NEAR', { icon: assets.tokenNear, name: 'NEAR Protocol' }],
  ['APT', { icon: assets.tokenApt, name: 'Aptos' }],
  ['ARB', { icon: assets.tokenArb, name: 'Arbitrum' }],
  ['OP', { icon: assets.tokenOp, name: 'Optimism' }],
  ['ATOM', { icon: assets.tokenAtom, name: 'Cosmos Hub' }],
  ['UNI', { icon: assets.tokenUni, name: 'Uniswap' }],
  ['AAVE', { icon: assets.tokenAave, name: 'Aave' }],
  ['FIL', { icon: assets.tokenFil, name: 'Filecoin' }],
  ['ICP', { icon: assets.tokenIcp, name: 'Internet Computer' }],
  ['ETC', { icon: assets.tokenEtc, name: 'Ethereum Classic' }],
  ['XLM', { icon: assets.tokenXlm, name: 'Stellar' }],
  ['HBAR', { icon: assets.tokenHbar, name: 'Hedera' }],
  ['INJ', { icon: assets.tokenInj, name: 'Injective' }],
  ['TIA', { icon: assets.tokenTia, name: 'Celestia' }],
  ['SEI', { icon: assets.tokenSei, name: 'Sei' }],
  ['WLD', { icon: assets.tokenWld, name: 'Worldcoin' }],
  ['HYPE', { icon: assets.tokenHype, name: 'Hyperliquid' }],
  ['ENA', { icon: assets.tokenEna, name: 'Ethena' }],
  ['ONDO', { icon: assets.tokenOndo, name: 'Ondo' }],
  ['TAO', { icon: assets.tokenTao, name: 'Bittensor' }],
  ['RENDER', { icon: assets.tokenRender, name: 'Render' }],
  ['ALGO', { icon: assets.tokenAlgo, name: 'Algorand' }],
  ['LDO', { icon: assets.tokenLdo, name: 'Lido DAO' }],
  ['JUP', { icon: assets.tokenJup, name: 'Jupiter' }],
  ['WIF', { icon: assets.tokenWif, name: 'dogwifhat' }],
  ['POL', { icon: assets.tokenPol, name: 'POL (ex-MATIC)' }],
  ['FET', { icon: assets.tokenFet, name: 'ASI Alliance' }],
])

export function getToken(symbol: string) {
  return tokens.get(symbol)
}

/** 列表要显示的币种：按 pairs 的顺序列出有图标的 USDT 交易对，再补上接口没有提供的设计稿币种。 */
export function getListedBases(designed: string[], pairs: MarketPair[]) {
  const offered = pairs.filter((pair) => pair.quote === 'USDT' && tokens.has(pair.base)).map((pair) => pair.base)
  return [...new Set([...offered, ...designed])]
}
