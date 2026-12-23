import { useEffect, useRef, useState } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { apiConfig } from './api/apiConfig.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import { hasMemberContract } from './api/memberApi.ts'
import type { LogoutResult } from './api/memberApi.ts'
import { makeMemberSession } from './memberSession.ts'
import { routeOnly } from './monitoring.ts'
import { NavProvider } from './NavProvider.tsx'
import { isMemberScreen, screenId } from './routes.ts'
import { useNav } from './nav.tsx'
import { shouldShowWelcome } from './loginMethods.ts'
import { ArticleScreen } from './screens/ArticleScreen.tsx'
import { ConnectScreen } from './screens/ConnectScreen.tsx'
import { DraftScreen } from './screens/DraftScreen.tsx'
import { ExploreScreen } from './screens/ExploreScreen.tsx'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { MarketScreen } from './screens/MarketScreen.tsx'
import { MemberLoginScreen } from './screens/MemberLoginScreen.tsx'
import { MeScreen } from './screens/MeScreen.tsx'
import { OrderScreen } from './screens/OrderScreen.tsx'
import { OrdersScreen } from './screens/OrdersScreen.tsx'
import { PairsScreen } from './screens/PairsScreen.tsx'
import { RoundScreen } from './screens/RoundScreen.tsx'
import { RulesScreen } from './screens/RulesScreen.tsx'
import './ui/peak.css'

/** 有会员时显示真实资料，否则显示静态示例。钱包在登录后不绑定，需要时再提示连接。 */
function Page({ member, onLogout }: {
  member?: { nickname: string }
  onLogout?: () => Promise<LogoutResult>
}) {
  const { screen } = useNav()
  switch (screen.kind) {
    case 'settings':
      return <MeScreen member={member} onLogout={onLogout} />
    case 'connect':
      return <ConnectScreen />
    case 'rules':
      return <RulesScreen />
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

/** 接入会员接口后，未登录时先显示欢迎页；游客可进入公开页面，会员页面继续要求登录。 */
export function MemberShell({ config }: { config: ApiConfig | null }) {
  const [session] = useState(() => makeMemberSession(config))
  const [member, setMember] = useState(() => session.getState())
  const [isBrowsing, setIsBrowsing] = useState(false)
  const { screen, tab } = useNav()
  const isLoggedIn = member.status === 'ready'
  const requiresMember = isMemberScreen(screen)
  const tabRef = useRef(tab)

  useEffect(() => {
    tabRef.current = tab
  }, [tab])

  useEffect(() => session.mount(setMember), [session])

  useEffect(() => {
    if (member.status === 'ready') tabRef.current('market')
  }, [member.status])

  if (shouldShowWelcome(isLoggedIn, isBrowsing, requiresMember)) {
    return (
      <MemberLoginScreen
        status={member.status === 'ready' ? 'signedOut' : member.status}
        session={session}
        config={config}
        onStart={() => {
          if (requiresMember) tab('market')
          setIsBrowsing(true)
        }}
        onAuthenticated={() => tab('market')}
      />
    )
  }
  const id = screenId(screen)
  return (
    <Page
      key={id}
      member={member.status === 'ready' ? { nickname: member.nickname } : undefined}
      onLogout={member.status === 'ready' ? session.logout : undefined}
    />
  )
}

/**
 * 未接入会员接口时只展示静态示例页面。欢迎页不依赖 Telegram 启动数据，目标页面保留到按下立即开始之后。
 * 钱包不在这里连接，下单和钱包功能需要时再提示（walletPrompt.ts）。
 */
function PreviewShell() {
  const { screen, tab } = useNav()
  const [started, setStarted] = useState(false)
  const requiresMember = isMemberScreen(screen)
  if (shouldShowWelcome(false, started, requiresMember)) {
    return (
      <LoginScreen
        onStart={() => {
          if (requiresMember) tab('market')
          setStarted(true)
        }}
      />
    )
  }
  return <Page key={screenId(screen)} />
}

function Shell() {
  const id = screenId(useNav().screen)
  // 换页回到顶部；key 让页面重新挂载，触发 .phone 的进入动效（Figma 原型：Dissolve 200ms ease-out）。
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [id])
  return (
    <>
      {hasMemberContract(apiConfig) ? <MemberShell config={apiConfig} /> : <PreviewShell />}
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
