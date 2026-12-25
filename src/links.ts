import { currentLanguage } from './language.ts'
import { targetNetwork } from './network.ts'
import type { TonNetwork } from './network.ts'

/** 汇率来源，CoinGecko 要求在使用处注明并链接。 */
export const coingeckoUrl = 'https://www.coingecko.com'

/**
 * 官网和文档站的地址，文档跟随当前语言，所以在点击或渲染时取用。测试环境用 tokenpeak.online，正式环境用 tokenpeak.io；
 * Vercel 的正式构建只接受 mainnet、其他构建只接受 testnet（vite.config.ts），所以按构建的网络区分。
 */
export function getLinks(network: TonNetwork | null = targetNetwork) {
  const host = network === 'testnet' ? 'tokenpeak.online' : 'tokenpeak.io'
  const docs = `https://docs.${host}/${currentLanguage()}/docs`
  return {
    rules: `${docs}/rules/rounds`,
    safety: `${docs}/safety/funds`,
    terms: `${docs}/legal/terms`,
    privacy: `${docs}/legal/privacy`,
    website: `https://${host}`,
  }
}
