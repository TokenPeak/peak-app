import { targetNetwork } from './network.ts'
import type { TonNetwork } from './network.ts'

/** 在底部弹层里显示的一页文档（DocSheet）。 */
export type Doc = { title: string; url: string }

/**
 * 官网和文档站的地址。测试环境用 tokenpeak.online，正式环境用 tokenpeak.io；
 * Vercel 的正式构建只接受 mainnet、其他构建只接受 testnet（vite.config.ts），所以按构建的网络区分。
 */
export function getLinks(network: TonNetwork | null) {
  const host = network === 'testnet' ? 'tokenpeak.online' : 'tokenpeak.io'
  // zh-CN 是文档的语言标识（英文是 en）。应用目前只开放简体中文，增加语言时改为跟随当前语言。
  const makeDoc = (title: string, path: string): Doc => ({ title, url: `https://docs.${host}/zh-CN/docs/${path}` })
  return {
    rules: makeDoc('预测规则', 'rules/rounds'),
    safety: makeDoc('安全与费用', 'safety/funds'),
    terms: makeDoc('用户协议', 'legal/terms'),
    privacy: makeDoc('隐私政策', 'legal/privacy'),
    website: `https://${host}`,
  }
}

export const links = getLinks(targetNetwork)
