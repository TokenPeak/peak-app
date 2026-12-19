import { useEffect } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { routeOnly } from './monitoring.ts'
import { NavProvider } from './NavProvider.tsx'
import { screenId } from './routes.ts'
import { useNav } from './nav.tsx'
import { ConnectScreen } from './screens/ConnectScreen.tsx'
import { DraftScreen } from './screens/DraftScreen.tsx'
import { MarketScreen } from './screens/MarketScreen.tsx'
import { MeScreen } from './screens/MeScreen.tsx'
import { OrderScreen } from './screens/OrderScreen.tsx'
import { OrdersScreen } from './screens/OrdersScreen.tsx'
import { PairsScreen } from './screens/PairsScreen.tsx'
import { PayoutScreen } from './screens/PayoutScreen.tsx'
import { RoundScreen } from './screens/RoundScreen.tsx'
import { RulesScreen } from './screens/RulesScreen.tsx'
import { VerifyScreen } from './screens/VerifyScreen.tsx'
import './ui/peak.css'

function Page() {
  const { screen } = useNav()
  switch (screen.kind) {
    case 'settings':
      return <MeScreen />
    case 'connect':
      return <ConnectScreen />
    case 'payout':
      return <PayoutScreen />
    case 'rules':
      return <RulesScreen />
    case 'pairs':
      return <PairsScreen />
    case 'draft':
      return <DraftScreen />
    case 'verify':
      return <VerifyScreen done={false} />
    case 'verified':
      return <VerifyScreen done />
    case 'order':
      return <OrderScreen id={screen.id} />
    case 'round':
      return <RoundScreen phase={screen.phase} />
    case 'tab':
      if (screen.tab === 'orders') return <OrdersScreen />
      if (screen.tab === 'me') return <MeScreen />
      return <MarketScreen />
  }
}

function Shell() {
  const id = screenId(useNav().screen)
  // 换页回到顶部；key 让页面重新挂载，触发 .phone 的进入动效（Figma 原型：Dissolve 200ms ease-out）。
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [id])
  return (
    <>
      <Page key={id} />
      {/* 换页只改 hash，Vercel 脚本不会自动计数。传 route 和 path 会关闭自动计数，改为首次加载和每次 id 变化各上报一次；route 不经过 routeOnly，只能用 screenId。 */}
      {import.meta.env.PROD && <Analytics route={`/${id}`} path="/" beforeSend={routeOnly} />}
    </>
  )
}

export default function App() {
  return (
    <>
      <NavProvider>
        <Shell />
      </NavProvider>
      {/* 开发模式下两个组件会从 va.vercel-scripts.com 加载调试脚本，只在生产构建（含 Vercel Preview）中挂载。 */}
      {import.meta.env.PROD && <SpeedInsights beforeSend={routeOnly} />}
    </>
  )
}
