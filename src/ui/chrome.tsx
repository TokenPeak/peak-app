import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Doc } from '../links.ts'
import { getNetworkNotice, networkLabel, shortAddress } from '../network.ts'
import type { TonNetwork, WalletNetworkState } from '../network.ts'
import { assets } from './assets.ts'
import { Icon } from './Icon.tsx'
import { getToken } from './tokens.ts'
import { useNav } from '../nav.tsx'
import type { TabName } from '../routes.ts'
import { openLink, useTelegramBack } from '../telegram.ts'
import { useToast } from '../toast.ts'

export function Loading({ children }: { children: ReactNode }) {
  return <span role="status" aria-atomic="true">{children}</span>
}

/** 全局短提示，由 Shell 挂载一次，内容来自 showToast（toast.ts）。容器一直存在，读屏才会播报新提示。 */
export function Toast() {
  const toast = useToast()
  return (
    <div className="toast-region">
      <Loading>{toast && <span key={toast.id} className="toast">{toast.text}</span>}</Loading>
    </div>
  )
}

/**
 * 底部弹层的公用外壳：原生 <dialog> 提供遮罩、焦点约束和 Esc。渲染即打开，卸载即关闭，焦点回到打开它的按钮。
 * 点遮罩、按 Esc 都调用 onClose，由调用方卸载；弹层里的关闭按钮也直接调用同一个函数。titleId 是弹层标题的 id。
 * isLocked 时点遮罩和 Esc 不关闭；连按 Esc 时浏览器仍会强制关闭，此时同样调用 onClose。
 */
export function Sheet({ titleId, className = '', isLocked = false, onClose, children }: {
  titleId: string
  className?: string
  isLocked?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={`sheet ${className}`.trim()}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (isLocked) event.preventDefault()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !isLocked) onClose()
      }}
      // 关闭事件是异步的：StrictMode 重新挂载后弹层已再次打开，不能当作关闭。
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
    >
      {children}
    </dialog>
  )
}

/**
 * 在底部弹层里显示文档站的一页，不离开应用。文档站是另一个来源，打不开时应用收不到通知，
 * 所以标题栏一直留着用浏览器打开的按钮。sandbox 不给顶层跳转权限，文档里的链接不会把整个应用换掉。
 */
export function DocSheet({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const [isLoading, setIsLoading] = useState(true)
  return (
    <Sheet titleId="doc-title" className="doc-sheet" onClose={onClose}>
      <div className="sheet-body">
        <span className="sheet-handle" />
        <header className="sheet-head">
          <RoundButton label="在浏览器中打开" onClick={() => openLink(doc.url)}>
            <Icon src={assets.iconExternalInk} size={20} />
          </RoundButton>
          <h2 id="doc-title">{doc.title}</h2>
          <RoundButton label="关闭" onClick={onClose}>
            <Icon src={assets.iconX} size={20} />
          </RoundButton>
        </header>
        <div className="doc-frame" aria-busy={isLoading}>
          <Loading>{isLoading && '正在加载…'}</Loading>
          <iframe
            src={doc.url}
            title={doc.title}
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            onLoad={() => setIsLoading(false)}
          />
        </div>
      </div>
    </Sheet>
  )
}

export function Phone({
  children,
  dock,
}: {
  children: ReactNode
  dock?: ReactNode
}) {
  return (
    <div className="phone">
      {children}
      {dock}
    </div>
  )
}

export function Lockup() {
  return (
    <div className="lockup" role="img" aria-label="Peak">
      <Icon src={assets.logoMark} size={28} height={17} />
      <Icon src={assets.logoWord} size={74} height={22} />
    </div>
  )
}

export function RoundButton({
  label,
  onClick,
  large,
  busy,
  children,
}: {
  label: string
  onClick?: () => void
  large?: boolean
  busy?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={large ? 'icon-button lg' : 'icon-button'}
      aria-label={label}
      aria-busy={busy}
      disabled={busy}
      onClick={onClick}
    >
      <span>{children}</span>
    </button>
  )
}

export function TabBar({ current }: { current: TabName | null }) {
  const { tab } = useNav()
  const items: { id: TabName; label: string; icon: string; active: string }[] = [
    { id: 'market', label: '市场', icon: assets.iconMarket, active: assets.iconMarketBrand },
    { id: 'orders', label: '订单', icon: assets.iconOrders, active: assets.iconOrdersBrand },
    { id: 'explore', label: '探索', icon: assets.iconCompass, active: assets.iconCompassBrand },
  ]
  return (
    <div className="dock">
      <nav className="tabs" aria-label="主导航">
        {items.map((item) => {
          const selected = item.id === current
          return (
            <button
              key={item.id}
              type="button"
              className="tab"
              aria-current={selected ? 'page' : undefined}
              onClick={() => tab(item.id)}
            >
              <Icon src={selected ? item.active : item.icon} size={20} />
              {item.label}
            </button>
          )
        })}
      </nav>
    </div>
  )
}

export function PrimaryButton({
  children,
  onClick,
  tone = 'brand',
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  tone?: 'brand' | 'tint'
  disabled?: boolean
}) {
  return (
    <div className="dock action-dock">
      <button type="button" className={`primary ${tone}`} onClick={onClick} disabled={disabled}>
        {children}
      </button>
    </div>
  )
}

/** 已连接钱包所在的 TON 网络（只在网络与本次构建的目标一致时显示）。 */
export function NetworkTag({ network }: { network: TonNetwork }) {
  return <span className={`network-tag ${network}`}>{networkLabel[network]}</span>
}

/** 钱包地址胶囊：TON 标志、缩略地址、已连接时的网络和箭头（设置页、市场首页）。 */
export function WalletChip({ address, network, label, onClick }: {
  address: string
  network?: TonNetwork
  label: string
  onClick: () => void
}) {
  return (
    <button type="button" className="address-chip" aria-label={label} onClick={onClick}>
      <Icon src={assets.tokenTon} size={19} />
      <span className="address-text">{shortAddress(address)}</span>
      {network && <NetworkTag network={network} />}
      <Icon src={assets.iconCaretMuted} size={13} />
    </button>
  )
}

/** 网络配置无效或钱包网络不符时的提示；可正常连接时不渲染。 */
export function WalletNetworkNotice({ state }: { state: WalletNetworkState }) {
  const notice = getNetworkNotice(state)
  if (!notice) return null
  return (
    <p className="network-notice" role="alert">
      {notice}
    </p>
  )
}

export function BackButton({ onClick }: { onClick: () => void }) {
  // Telegram 内由顶栏原生返回执行同一 onClick，这里只留 44px 占位，避免出现两个返回。
  const isNativeBack = useTelegramBack(onClick)
  if (isNativeBack) return <div className="icon-button" />
  return (
    <RoundButton label="返回" onClick={onClick}>
      <Icon src={assets.iconArrowLeft} size={20} />
    </RoundButton>
  )
}

export function InfoButton({ onClick }: { onClick: () => void }) {
  return (
    <RoundButton label="说明" onClick={onClick}>
      <Icon src={assets.iconInfo} size={20} />
    </RoundButton>
  )
}

/** 二级页导航栏：返回 + 居中标题（页面 h1）+ 说明或占位。 */
export function NavBar({
  title,
  onBack,
  onInfo,
}: {
  title: string
  onBack: () => void
  onInfo?: () => void
}) {
  return (
    <header className="topbar topbar-nav">
      <BackButton onClick={onBack} />
      <h1 className="screen-title">{title}</h1>
      {onInfo ? <InfoButton onClick={onInfo} /> : <div className="icon-button" />}
    </header>
  )
}

/** 单个币种标志；没有设计图标时留空。 */
export function TokenMark({ symbol, size, className }: { symbol: string; size: number; className?: string }) {
  const token = getToken(symbol)
  return token ? <img className={className} src={token.icon} alt="" width={size} height={size} /> : null
}

/** 交易对标志：基准币在前、USDT 在后，直径/圆心距为 24/16、34/22、44/29。 */
export function Pair({ base = 'SOL', size = 24 }: { base?: string; size?: 24 | 34 | 44 }) {
  return (
    <span className={size === 44 ? 'pair xl' : size === 34 ? 'pair lg' : 'pair'}>
      <img className="usdt" src={assets.tokenUsdt} alt="" width={size} height={size} />
      <Icon className="dot" src={assets.pairDot} size={size + 3} />
      <TokenMark className="base" symbol={base} size={size} />
    </span>
  )
}

export function PairName({ base = 'SOL' }: { base?: string }) {
  return (
    <span className="pair-text">
      {base}
      <i> / </i>USDT
    </span>
  )
}

export type Side = 'up' | 'down'

const sideLabel: Record<Side, string> = { up: '看涨', down: '看跌' }

/** 方向用箭头、文字和色彩共同表达（Figma Peak / Direction）。 */
export function SidePill({ side }: { side: Side }) {
  return (
    <span className={`pill ${side}`}>
      <Icon src={side === 'up' ? assets.iconArrowUp : assets.iconArrowDownRed} size={15} />
      {sideLabel[side]}
    </span>
  )
}

export type Tone = 'brand' | 'up' | 'down' | 'warn' | 'muted'

/** 信息行（Figma Peak / Detail row）：数字值用 Inter（Data/Body），中文值用 Noto Sans SC。 */
export function Detail({ k, v, tone }: { k: string; v: string; tone?: Tone }) {
  const zh = /[\u4e00-\u9fff]/.test(v)
  return (
    <div className="detail">
      <span className="k">{k}</span>
      <span className={['v', zh && 'zh', tone && `tone-${tone}`].filter(Boolean).join(' ')}>{v}</span>
    </div>
  )
}
