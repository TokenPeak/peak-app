import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TonConnect, TonConnectUI, TonConnectUIProvider } from '@tonconnect/ui-react'
import { apiConfig } from './api/apiConfig.ts'
import App from './App.tsx'
import { targetNetwork, watchWalletNetwork } from './network.ts'
import { getWalletReturn, startTelegram } from './telegram.ts'
import { currentTheme, tonConnectTheme } from './theme.ts'
import { watchUpdates } from './update.ts'
import './index.css'

const appUrl = (import.meta.env.VITE_APP_URL || window.location.origin).replace(/\/$/, '')
const manifestUrl = new URL('/tonconnect-manifest.json', appUrl).href

// 首次渲染前确定是否在 Telegram 内使用顶栏原生返回（最多等 3 秒）。
await startTelegram()

const uiPreferences = { theme: tonConnectTheme(currentTheme()), borderRadius: 's' } as const

// 接入会员接口后，钱包会话只留在内存里，不恢复、不上报 SDK 统计。
function makeMemberWalletUi() {
  const storage = new Map<string, string>()
  const eventDispatcher = {
    async dispatchEvent() {},
    async addEventListener() { return () => {} },
  }
  const connector = new TonConnect({
    manifestUrl,
    analytics: { mode: 'off' },
    eventDispatcher,
    storage: {
      async setItem(key, value) { storage.set(key, value) },
      async getItem(key) { return storage.get(key) ?? null },
      async removeItem(key) { storage.delete(key) },
    },
  })
  return new TonConnectUI({
    connector,
    eventDispatcher,
    restoreConnection: false,
    actionsConfiguration: { returnStrategy: getWalletReturn() },
    uiPreferences,
  })
}

// SDK 在下一个宏任务恢复会话。在此之前限定网络，配置无效时关闭恢复。
const tonConnectUI = apiConfig
  ? makeMemberWalletUi()
  : new TonConnectUI({ manifestUrl, uiPreferences, restoreConnection: targetNetwork !== null })
watchWalletNetwork(tonConnectUI)
// 开发服务器没有 version.json。
if (import.meta.env.PROD) watchUpdates(tonConnectUI)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TonConnectUIProvider instance={tonConnectUI}>
      <App />
    </TonConnectUIProvider>
  </StrictMode>,
)
