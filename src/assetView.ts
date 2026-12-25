const storageKey = 'peak.assets'

/** 资产卡数值的显示状态，按点击的顺序：粒子遮住、两位小数、完整精度。 */
export const assetViews = ['hidden', 'shown', 'exact'] as const
export type AssetView = (typeof assetViews)[number]

/**
 * 这个钱包上次的显示状态，没有记录时为遮住。记录里的地址只用来判断是不是同一个钱包：换了钱包就清除记录，
 * 换回来也重新遮住（项目负责人 2026-12-25 的决定）。
 */
export function readAssetView(address: string): AssetView {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    const { address: owner, view } = (saved ?? {}) as Record<string, unknown>
    const known = assetViews.find((name) => name === view)
    if (owner === address && known) return known
  } catch {
    // 存储不可用或内容损坏时遮住。
  }
  clearAssetView()
  return 'hidden'
}

export function saveAssetView(address: string, view: AssetView) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ address, view }))
  } catch {
    // WebView 禁用存储时只在当前页面生效。
  }
}

/** 换钱包或退出登录时调用。 */
export function clearAssetView() {
  try {
    localStorage.removeItem(storageKey)
  } catch {
    // 存储不可用时没有可清除的内容。
  }
}
