import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TonConnectUIProvider } from '@tonconnect/ui-react'
import App from './App.tsx'
import { currentTheme, tonConnectTheme } from './theme.ts'
import './index.css'

const appUrl = (import.meta.env.VITE_APP_URL || window.location.origin).replace(/\/$/, '')
const manifestUrl = new URL('/tonconnect-manifest.json', appUrl).href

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
