import type { MemberState } from './memberSession.ts'

export type LoginMethod = 'ton' | 'telegram' | 'email'
export type LoginStatus = Exclude<MemberState['status'], 'ready'>

export const loginMethodLabels: Record<LoginMethod, string> = {
  email: '电子邮箱',
  telegram: 'Telegram',
  ton: 'TON Connect',
}

export function loginNotice(status: LoginStatus) {
  switch (status) {
    case 'signedOut':
    case 'loading':
      return ''
    case 'outside':
      return '请在 Telegram 小程序内使用 Telegram 登录'
    case 'missingLaunch':
    case 'launchRejected':
      return '登录信息无效或已过期，请重新打开小程序'
    case 'expired':
    case 'unauthorized':
      return '登录已失效，请重新登录'
    case 'incomplete':
      return '无法确认登录结果，请重试'
    case 'unavailable':
      return '登录服务暂不可用，请稍后重试'
    case 'invalidCode':
      return '验证码错误或已失效，请重新获取'
    case 'badEmail':
      return '邮箱格式不正确'
    case 'rateLimited':
      return '操作过于频繁，请稍后再试'
    case 'invalidProof':
    case 'badAddress':
    case 'domainRejected':
    case 'challengeInvalid':
      return '钱包验证未通过，请重新连接钱包'
    default:
      return '登录失败，请重试'
  }
}

type WalletBridge = { tonconnect?: { isWalletBrowser?: unknown } }

/**
 * 判断当前页面是否在 TON 钱包的内置浏览器中。钱包 WebView 注入的桥对象带有
 * tonconnect.isWalletBrowser = true；全局变量名由各家钱包决定，所以遍历注入对象。
 */
export function isWalletBrowser(): boolean {
  if (typeof window === 'undefined') return false
  for (const key of Object.keys(window)) {
    let value: unknown
    try {
      value = (window as unknown as Record<string, unknown>)[key]
    } catch {
      continue
    }
    if (!value || typeof value !== 'object') continue
    const bridge = (value as WalletBridge).tonconnect
    if (bridge && typeof bridge === 'object' && bridge.isWalletBrowser === true) return true
  }
  return false
}

/** 欢迎页登录方式顺序：Telegram 内 Telegram 第一，钱包内 TON Connect 第一。 */
export function getLoginMethodOrder({ isTelegram, inWalletBrowser }: {
  isTelegram: boolean
  inWalletBrowser: boolean
}): LoginMethod[] {
  if (isTelegram) return ['telegram', 'ton', 'email']
  if (inWalletBrowser) return ['ton', 'telegram', 'email']
  return ['ton', 'telegram', 'email']
}

/** 未登录时，未开始浏览或位于会员页面才显示欢迎页；游客可浏览公开行情与钱包页。 */
export function shouldShowWelcome(isLoggedIn: boolean, isBrowsing: boolean, requiresMember: boolean) {
  return !isLoggedIn && (!isBrowsing || requiresMember)
}
