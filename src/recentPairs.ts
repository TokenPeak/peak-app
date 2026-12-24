import { isPairCode } from './api/marketApi.ts'

const storageKey = 'peak.recent'
const maxPairs = 4

export type RecentPair = { code: string; base: string; quote: string }

const isSymbol = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9]{1,16}$/.test(value)

/** 最近看过的交易对，最新的在前。只记在这个浏览器里，不含价格；存储里不合格的内容一律忽略。 */
export function readRecentPairs(): RecentPair[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.filter((pair): pair is RecentPair => isPairCode(pair?.code) && isSymbol(pair.base) && isSymbol(pair.quote))
      .slice(0, maxPairs).map(({ code, base, quote }) => ({ code, base, quote }))
  } catch {
    return []
  }
}

/** 退出登录时调用，下一位用户不会看到之前的浏览记录。 */
export function clearRecentPairs() {
  try {
    localStorage.removeItem(storageKey)
  } catch {
    // 存储不可用时没有可清除的内容。
  }
}

export function saveRecentPair({ code, base, quote }: RecentPair) {
  const pairs = [{ code, base, quote }, ...readRecentPairs().filter((pair) => pair.code !== code)].slice(0, maxPairs)
  try {
    localStorage.setItem(storageKey, JSON.stringify(pairs))
  } catch {
    // WebView 禁用存储时不记录，页面不显示“最近浏览”。
  }
}
