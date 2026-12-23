export type LoginMethod = 'ton' | 'telegram' | 'email'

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
