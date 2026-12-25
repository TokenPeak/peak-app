import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { TextKey } from '../language.ts'
import { getNetworkNotice, networkLabel, shortAddress } from '../network.ts'
import type { TonNetwork, WalletNetworkState } from '../network.ts'
import { assets } from './assets.ts'
import { Icon } from './Icon.tsx'
import { getToken } from './tokens.ts'
import { useNav } from '../nav.tsx'
import type { TabName } from '../routes.ts'
import { useTelegramBack } from '../telegram.ts'
import { useToast } from '../toast.ts'
import { translate } from '../language.ts'

export function Loading({ children }: { children: ReactNode }) {
  return <span role="status" aria-atomic="true">{children}</span>
}

/** 首次加载时占住文字位置的骨骼条：宽高取自 children 里的示意文字，文字本身不显示、不朗读。加载状态另用 Loading 播报。 */
export function Skeleton({ children }: { children: string }) {
  return <span className="skeleton" aria-hidden="true">{children}</span>
}

/**
 * 单行文字：放得下时静止，放不下时在原位来回滚动，不换行，也不撑开所在的块。只用于译文已经不能再短的地方。
 * 宽度取自外层，外层要有确定的宽度（例如纵向 flex 里的一行）。
 */
export function Marquee({ children }: { children: string }) {
  return <span className="marquee"><span>{children}</span></span>
}

/** 全局短提示，内容来自 showToast（toast.ts）。由 Shell 挂载一次；弹层打开时页面不可用，改由弹层里的那一个显示。容器一直存在，读屏才会播报新提示。 */
export function Toast() {
  const toast = useToast()
  return (
    <div className="toast-region">
      <Loading>{toast && <span key={toast.id} className="toast">{toast.text}</span>}</Loading>
    </div>
  )
}

/** 弹层打开期间页面不滚动；滚动条占宽度的浏览器保留它的位置，页面不会左右跳动。返回恢复函数。 */
function lockPage(dialog: HTMLDialogElement) {
  const { style, clientWidth } = document.documentElement
  if (window.innerWidth > clientWidth) style.scrollbarGutter = 'stable'
  style.overflow = 'hidden'
  dialog.addEventListener('touchmove', holdPage, { passive: false })
  return () => {
    style.overflow = ''
    style.scrollbarGutter = ''
    dialog.removeEventListener('touchmove', holdPage)
  }
}

/** iOS 弹出键盘后，overflow: hidden 挡不住整页拖动：手指不在弹层的可滚动区域里时，取消这次滑动。 */
function holdPage(event: TouchEvent) {
  if (event.touches.length > 1) return
  const dialog = event.currentTarget as Element
  for (let element = event.target as Element | null; element && dialog.contains(element); element = element.parentElement) {
    if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY)) return
  }
  event.preventDefault()
}

/**
 * 底部弹层的公用外壳：原生 <dialog> 提供遮罩、焦点约束和 Esc。渲染即打开，卸载即关闭，焦点回到打开它的按钮。
 * 点遮罩、按 Esc 都调用 onClose，由调用方卸载；弹层里的关闭按钮也直接调用同一个函数。titleId 是弹层标题的 id。
 * isLocked 时点遮罩和 Esc 不关闭；连按 Esc 时浏览器仍会强制关闭，此时同样调用 onClose。
 * 打开时聚焦第一个可聚焦的元素。它是输入框时手机同时弹出键盘，但 iOS 只允许在点按时或键盘已经打开时这样做：要在点按里直接打开弹层，或先让键盘留着。
 * 弹层里第一个可聚焦的是按钮时改为聚焦标题（标题设 tabIndex={-1}）：浏览器会给自动聚焦的按钮画出方形焦点框，用户并没有用键盘。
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
    if (!dialog) return
    dialog.showModal()
    const unlockPage = lockPage(dialog)
    if (document.activeElement?.matches('button')) document.getElementById(titleId)?.focus()
    return () => {
      unlockPage()
      dialog.close()
    }
  }, [titleId])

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
      <Toast />
    </dialog>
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
    { id: 'market', label: translate('tab.markets'), icon: assets.iconMarket, active: assets.iconMarketBrand },
    { id: 'orders', label: translate('tab.orders'), icon: assets.iconOrders, active: assets.iconOrdersBrand },
    { id: 'explore', label: translate('tab.explore'), icon: assets.iconCompass, active: assets.iconCompassBrand },
  ]
  return (
    <div className="dock">
      <nav className="tabs" aria-label={translate('tab.label')}>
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
  return <span className={`network-tag ${network}`}>{translate(networkLabel[network])}</span>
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
      <span className="address-details">
        <span className="address-text">{shortAddress(address)}</span>
        {network && <NetworkTag network={network} />}
        <Icon src={assets.iconCaretMuted} size={13} />
      </span>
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
    <RoundButton label={translate('common.back')} onClick={onClick}>
      <Icon src={assets.iconArrowLeft} size={20} />
    </RoundButton>
  )
}

export function InfoButton({ onClick }: { onClick: () => void }) {
  return (
    <RoundButton label={translate('common.info')} onClick={onClick}>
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

const sideLabel: Record<Side, TextKey> = { up: 'common.up', down: 'common.down' }

/** 方向用箭头、文字和色彩共同表达（Figma Peak / Direction）。 */
export function SidePill({ side }: { side: Side }) {
  return (
    <span className={`pill ${side}`}>
      <Icon src={side === 'up' ? assets.iconArrowUp : assets.iconArrowDownRed} size={15} />
      {translate(sideLabel[side])}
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
