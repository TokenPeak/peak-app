import { useContext, useEffect, useState } from 'react'
import { TonConnectUIContext } from '@tonconnect/ui-react'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { apiConfig } from './api/apiConfig.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import { hasMemberContract } from './api/memberApi.ts'
import type { WalletApi } from './api/memberApi.ts'
import { initialMemberState, makeMemberSession } from './memberSession.ts'
import { routeOnly } from './monitoring.ts'
import { NavProvider } from './NavProvider.tsx'
import { screenId } from './routes.ts'
import { useNav } from './nav.tsx'
import { getLaunchStatus } from './telegram.ts'
import { makeWalletFlow } from './walletFlow.ts'
import type { WalletProps, WalletView } from './walletFlow.ts'
import { BindWalletScreen } from './screens/BindWalletScreen.tsx'
import { ConnectScreen } from './screens/ConnectScreen.tsx'
import { ArticleScreen } from './screens/ArticleScreen.tsx'
import { DraftScreen } from './screens/DraftScreen.tsx'
import { ExploreScreen } from './screens/ExploreScreen.tsx'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { MarketScreen } from './screens/MarketScreen.tsx'
import { MemberWalletsScreen } from './screens/MemberWalletsScreen.tsx'
import { MeScreen } from './screens/MeScreen.tsx'
import { OrderScreen } from './screens/OrderScreen.tsx'
import { OrdersScreen } from './screens/OrdersScreen.tsx'
import { PairsScreen } from './screens/PairsScreen.tsx'
import { PayoutScreen } from './screens/PayoutScreen.tsx'
import { RoundScreen } from './screens/RoundScreen.tsx'
import { RulesScreen } from './screens/RulesScreen.tsx'
import { VerifyScreen } from './screens/VerifyScreen.tsx'
import './ui/peak.css'

type Member = { nickname: string; wallet: WalletProps }

/** 有会员时显示真实资料和钱包绑定，否则显示静态示例。 */
function Page({ member }: { member?: Member }) {
  const { screen } = useNav()
  const profile = member && { nickname: member.nickname, wallets: member.wallet.view.wallets }
  switch (screen.kind) {
    case 'settings':
      return <MeScreen member={profile} />
    case 'connect':
      return <ConnectScreen />
    case 'payout':
      return member ? <MemberWalletsScreen {...member.wallet} /> : <PayoutScreen />
    case 'rules':
      return <RulesScreen />
    case 'pairs':
      return <PairsScreen />
    case 'draft':
      return <DraftScreen />
    case 'learn':
    case 'guide':
      return <ArticleScreen id={screen.kind} />
    case 'verify':
    case 'verified':
      if (member) return <BindWalletScreen {...member.wallet} />
      return <VerifyScreen done={screen.kind === 'verified'} />
    case 'order':
      return <OrderScreen id={screen.id} />
    case 'round':
      return <RoundScreen phase={screen.phase} pair={screen.pair} />
    case 'tab':
      if (screen.tab === 'orders') return <OrdersScreen />
      if (screen.tab === 'explore') return <ExploreScreen />
      if (screen.tab === 'me') return <MeScreen member={profile} />
      return <MarketScreen />
  }
}

function MemberPages({ nickname, api }: { nickname: string; api?: WalletApi }) {
  const { screen, push, back } = useNav()
  const id = screenId(screen)
  const ui = useContext(TonConnectUIContext)
  const [view, setView] = useState<WalletView>()
  const [flow] = useState(() => makeWalletFlow(api, ui, setView))
  const isBinding = id === 'verify' || id === 'verified'

  useEffect(() => {
    const cleanup = flow.attach()
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void flow.refresh() })
    return () => {
      cancelled = true
      cleanup()
    }
  }, [flow])

  useEffect(() => {
    if (isBinding) return () => flow.cancel()
  }, [flow, isBinding])

  const wallet: WalletProps = {
    view: view ?? flow.initial,
    connected: !!ui?.connector.wallet,
    network: api?.config.network,
    canBind: flow.canBind,
    onRefresh: flow.refresh,
    onStart: (role) => { if (flow.start(role)) push({ kind: 'verify' }) },
    onConnect: flow.connect,
    onDisconnect: flow.disconnect,
    onConfirm: flow.confirm,
    onCancel: back,
  }
  return <Page key={id} member={{ nickname, wallet }} />
}

/** 接入会员接口后，登录成功前只显示登录页，目标页面保留到登录之后。 */
export function MemberShell({ config }: { config: ApiConfig | null }) {
  const [member, setMember] = useState(() => initialMemberState(config))
  const [session] = useState(() => makeMemberSession(config, setMember))

  useEffect(() => {
    window.addEventListener('pagehide', session.reset)
    document.addEventListener('visibilitychange', session.checkExpiry)
    return () => {
      window.removeEventListener('pagehide', session.reset)
      document.removeEventListener('visibilitychange', session.checkExpiry)
      session.dispose()
    }
  }, [session])

  if (member.status !== 'ready') return <LoginScreen status={member.status} onLogin={session.login} />
  return <MemberPages nickname={member.nickname} api={session.getWalletApi()} />
}

/**
 * 未接入会员接口时，点登录按钮只确认 Telegram 启动数据，不经服务端校验；目标页面保留到登录之后。
 * 钱包不在这里连接，下单和钱包功能需要时再提示（walletPrompt.ts）。
 */
function TelegramShell({ id }: { id: string }) {
  const [status, setStatus] = useState<'signedOut' | ReturnType<typeof getLaunchStatus>>('signedOut')
  if (status !== 'ready') return <LoginScreen status={status} onLogin={() => setStatus(getLaunchStatus())} />
  return <Page key={id} />
}

function Shell() {
  const id = screenId(useNav().screen)
  // 换页回到顶部；key 让页面重新挂载，触发 .phone 的进入动效（Figma 原型：Dissolve 200ms ease-out）。
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [id])
  return (
    <>
      {hasMemberContract(apiConfig) ? <MemberShell config={apiConfig} /> : <TelegramShell id={id} />}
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
