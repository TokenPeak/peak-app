import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TonConnectUI, TonConnectUIProvider } from '@tonconnect/ui-react'
import App from './App.tsx'
import { targetNetwork, watchWalletNetwork } from './network.ts'
import { startTelegram } from './telegram.ts'
import { currentTheme, tonConnectTheme } from './theme.ts'
import './index.css'

const appUrl = (import.meta.env.VITE_APP_URL || window.location.origin).replace(/\/$/, '')
const manifestUrl = new URL('/tonconnect-manifest.json', appUrl).href

// 首次渲染前确定是否在 Telegram 内使用顶栏原生返回（最多等 3 秒）。
await startTelegram()

// SDK 在下一个宏任务恢复会话。在此之前限定网络，配置无效时关闭恢复。
const tonConnectUI = new TonConnectUI({
  manifestUrl,
  uiPreferences: { theme: tonConnectTheme(currentTheme()), borderRadius: 's' },
  restoreConnection: targetNetwork !== null,
})
watchWalletNetwork(tonConnectUI)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TonConnectUIProvider instance={tonConnectUI}>
      <App />
    </TonConnectUIProvider>
  </StrictMode>,
)
