import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TonConnectUIProvider } from '@tonconnect/ui-react'
import App from './App.tsx'
import { startTelegram } from './telegram.ts'
import { currentTheme, tonConnectTheme } from './theme.ts'
import './index.css'

const appUrl = (import.meta.env.VITE_APP_URL || window.location.origin).replace(/\/$/, '')
const manifestUrl = new URL('/tonconnect-manifest.json', appUrl).href

// 首次渲染前确定是否在 Telegram 内使用顶栏原生返回（最多等 3 秒）。
await startTelegram()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TonConnectUIProvider
      manifestUrl={manifestUrl}
      uiPreferences={{ theme: tonConnectTheme(currentTheme()), borderRadius: 's' }}
    >
      <App />
    </TonConnectUIProvider>
  </StrictMode>,
)
