import { THEME, useTonConnectUI } from '@tonconnect/ui-react'

export type Theme = 'light' | 'dark'

// index.html 首屏脚本按同一存储键在渲染前设置 data-theme，改键名时两处一起改。
const storageKey = 'peak.theme'

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export function tonConnectTheme(theme: Theme) {
  return theme === 'dark' ? THEME.DARK : THEME.LIGHT
}

/** 切换全局主题：页面配色、TON Connect 弹窗，并记住选择。 */
export function useSetTheme() {
  const [, setOptions] = useTonConnectUI()
  return (theme: Theme) => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem(storageKey, theme)
    } catch {
      // WebView 禁用存储时只在当前页面生效，刷新后回到浅色。
    }
    setOptions({ uiPreferences: { theme: tonConnectTheme(theme) } })
  }
}
