import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { apiConfig } from './api/apiConfig.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import { hasMemberContract } from './api/memberApi.ts'
import { useCurrency } from './currency.ts'
import { useLanguage } from './language.ts'
import type { LogoutResult } from './api/memberApi.ts'
import { makeMemberSession } from './memberSession.ts'
import type { Member } from './memberSession.ts'
import { routeOnly } from './monitoring.ts'
import { NavProvider } from './NavProvider.tsx'
import { screenId } from './routes.ts'
import { useNav } from './nav.tsx'
import { ArticleScreen } from './screens/ArticleScreen.tsx'
import { ConnectScreen } from './screens/ConnectScreen.tsx'
import { DraftScreen } from './screens/DraftScreen.tsx'
import { ExploreScreen } from './screens/ExploreScreen.tsx'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { MarketScreen } from './screens/MarketScreen.tsx'
import { MemberAuthScreen } from './screens/MemberAuthScreen.tsx'
import { MeScreen } from './screens/MeScreen.tsx'
import { OrderScreen } from './screens/OrderScreen.tsx'
import { OrdersScreen } from './screens/OrdersScreen.tsx'
import { PairsScreen } from './screens/PairsScreen.tsx'
import { RoundScreen } from './screens/RoundScreen.tsx'
import { Toast } from './ui/chrome.tsx'
import { useWalletPrompt } from './walletPrompt.ts'
import './ui/peak.css'

/** 有会员时显示真实资料，否则显示静态示例。钱包在登录后不绑定，需要时再提示连接。 */
function Page({ member, onLogout }: {
  member?: Member
  onLogout: () => Promise<LogoutResult>
}) {
  const { screen } = useNav()
  switch (screen.kind) {
    case 'settings':
      return <MeScreen member={member} onLogout={onLogout} />
    case 'connect':
      return <ConnectScreen />
    case 'pairs':
      return <PairsScreen />
    case 'draft':
      return <DraftScreen />
    case 'learn':
    case 'guide':
      return <ArticleScreen id={screen.kind} />
    case 'order':
      return <OrderScreen id={screen.id} />
    case 'round':
      return <RoundScreen phase={screen.phase} pair={screen.pair} />
    case 'tab':
      if (screen.tab === 'orders') return <OrdersScreen />
      if (screen.tab === 'explore') return <ExploreScreen />
      if (screen.tab === 'me') return <MeScreen member={member} onLogout={onLogout} />
      return <MarketScreen />
  }
}

/** 接入会员接口后，未登录时只显示登录页。登录成功后进入市场首页，刷新后恢复的登录则留在当前页面；用邮箱或 Telegram 登录的，再弹出与下单前相同的钱包提示，可以取消。 */
export function MemberShell({ config }: { config: ApiConfig | null }) {
  const [session] = useState(() => makeMemberSession(config))
  const [member, setMember] = useState(() => session.getState())
  const { screen, tab } = useNav()
  const openHome = useEffectEvent(() => tab('market'))
  const promptWallet = useWalletPrompt()
  const askForWallet = useEffectEvent(() => void promptWallet(() => {}))

  useEffect(() => session.mount(setMember), [session])

  const isReady = member.status === 'ready'
  const needsWallet = member.status === 'ready' && member.needsWallet
  const isRestored = useRef(isReady)
  useEffect(() => {
    if (!isReady) isRestored.current = false
    if (!isReady || isRestored.current) return
    openHome()
    if (!needsWallet) return
    // 等首页进入动效（200ms）结束再弹：普通浏览器的 confirm 会停住页面，太早弹出时背后还是登录页。
    const timer = setTimeout(askForWallet, 300)
    return () => clearTimeout(timer)
  }, [isReady, needsWallet])

  if (member.status !== 'ready') return <MemberAuthScreen status={member.status} session={session} config={config} />
  return <Page key={screenId(screen)} member={member} onLogout={session.logout} />
}

/**
 * 未接入会员接口时只展示静态示例页面。登录页不依赖 Telegram 启动数据，目标页面保留到按下立即开始之后。
 * 钱包不在这里连接，下单和钱包功能需要时再提示（walletPrompt.ts）。
 */
function PreviewShell() {
  const { screen } = useNav()
  const [hasStarted, setHasStarted] = useState(false)
  if (!hasStarted) return <LoginScreen onStart={() => setHasStarted(true)} />
  return (
    <Page
      key={screenId(screen)}
      onLogout={async () => {
        setHasStarted(false)
        return 'ok'
      }}
    />
  )
}

function Shell() {
  useLanguage()
  useCurrency()
  const id = screenId(useNav().screen)
  // 换页回到顶部；key 让页面重新挂载，触发 .phone 的进入动效（Figma 原型：Dissolve 200ms ease-out）。
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [id])
  return (
    <>
      {hasMemberContract(apiConfig) ? <MemberShell config={apiConfig} /> : <PreviewShell />}
      <Toast />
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
