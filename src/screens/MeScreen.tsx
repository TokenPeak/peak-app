import { useState } from 'react'
import { useTonConnectUI } from '@tonconnect/ui-react'
import type { LogoutResult } from '../api/memberApi.ts'
import { links } from '../links.ts'
import type { Doc } from '../links.ts'
import type { Member } from '../memberSession.ts'
import { clearRecentPairs } from '../recentPairs.ts'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { DocSheet, Loading, Lockup, Phone, RoundButton, TabBar, WalletChip, WalletNetworkNotice } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import { networkLabel, useWalletNetwork } from '../network.ts'
import { getTelegramUser, openLink } from '../telegram.ts'
import { currentTheme, useSetTheme } from '../theme.ts'
import { useWalletPrompt } from '../walletPrompt.ts'

declare const peakVersionLabel: string

function RowIcon({ src, tone, size = 24 }: { src: string; tone: string; size?: number }) {
  return (
    <span className={`badge ${tone}`}>
      <Icon src={src} size={size} />
    </span>
  )
}

function DarkModeSwitch() {
  const setTheme = useSetTheme()
  const [checked, setChecked] = useState(() => currentTheme() === 'dark')

  function toggle() {
    const next = !checked
    setChecked(next)
    setTheme(next ? 'dark' : 'light')
  }

  return (
    <button type="button" className="row theme-row" role="switch" aria-checked={checked} onClick={toggle}>
      <span className="row-main">
        <RowIcon src={assets.iconMoon} tone="tint" size={20} />
        深色模式
      </span>
      <span className="theme-switch" aria-hidden="true" />
    </button>
  )
}

function StaticRow({ icon, tone, label, detail }: { icon: string; tone: string; label: string; detail?: string }) {
  return (
    <div className="row">
      <span className="row-main">
        <RowIcon src={icon} tone={tone} />
        {label}
      </span>
      <span className="row-side">
        {detail}
        <Icon src={assets.iconChevron} size={15} />
      </span>
    </div>
  )
}

/** 打开一页文档或官网的一行。 */
function LinkRow({ icon, tone, size, label, onClick }: {
  icon: string
  tone: string
  size?: number
  label: string
  onClick: () => void
}) {
  return (
    <button type="button" className="row" onClick={onClick}>
      <span className="row-main">
        <RowIcon src={icon} tone={tone} size={size} />
        {label}
      </span>
      <span className="row-side">
        <Icon src={assets.iconChevron} size={15} />
      </span>
    </button>
  )
}

/** Telegram 登录显示头像和名称；邮箱、钱包登录显示平台标志，名称处是邮箱地址或“通过某钱包登录”。 */
function getProfileName(member: Member | undefined, telegramName: string | undefined) {
  if (member?.method === 'email') return member.account
  if (member?.method === 'ton') return `通过 ${member.account || 'TON 钱包'} 登录`
  return member?.nickname || telegramName || '昵称'
}

export function MeScreen({ member, onLogout }: {
  member?: Member
  onLogout: () => Promise<LogoutResult>
}) {
  const { push, tab } = useNav()
  const [ui] = useTonConnectUI()
  const network = useWalletNetwork()
  // 在 Telegram 里也可以用邮箱或钱包登录，这时启动数据里的头像和名称不属于当前会员。
  const hasTelegramProfile = !member || member.method === 'telegram'
  const telegramUser = hasTelegramProfile ? getTelegramUser() : null
  const [doc, setDoc] = useState<Doc | null>(null)
  const [hasPhotoError, setHasPhotoError] = useState(false)
  const [logoutState, setLogoutState] = useState<'idle' | 'loading' | 'error'>('idle')
  const photo = hasPhotoError ? '' : telegramUser?.photo
  const withWallet = useWalletPrompt()
  const openWallet = () => withWallet(() => push({ kind: 'connect' }))

  async function logout() {
    setLogoutState('loading')
    const result = await onLogout()
    if (result !== 'ok' && result !== 'unauthorized') {
      setLogoutState('error')
      return
    }
    // 会话由 onLogout 清除，这里清除这位用户留在本机的浏览记录和钱包连接。深色模式是设备偏好，保留。
    clearRecentPairs()
    if (ui.connected) ui.disconnect().catch(() => {})
  }

  return (
    <Phone dock={<TabBar current={null} />}>
      <header className="topbar">
        <Lockup />
        <RoundButton label="退出登录" busy={logoutState === 'loading'} onClick={() => void logout()}>
          <Icon src={assets.iconLogOut} size={21.818} />
        </RoundButton>
      </header>
      <div className="phone-body profile-body">
        <section className="profile">
          {photo ? (
            <img
              className="avatar-photo"
              src={photo}
              alt=""
              width={64}
              height={64}
              referrerPolicy="no-referrer"
              onError={() => setHasPhotoError(true)}
            />
          ) : hasTelegramProfile ? (
            <Icon src={assets.avatar} size={64} />
          ) : (
            <span className="avatar-logo"><Icon src={assets.logoMark} size={40} height={24.286} /></span>
          )}
          <h1><span className="sr-only">我的设置，</span><bdi>{getProfileName(member, telegramUser?.name)}</bdi></h1>
          {network.status === 'connected' ? (
            <WalletChip
              address={network.address}
              network={network.target}
              label={`钱包地址 ${network.address}，TON ${networkLabel[network.target]}`}
              onClick={openWallet}
            />
          ) : (
            <button type="button" className="address-chip" onClick={openWallet}>
              <Icon src={assets.tokenTon} size={19} />
              连接钱包
              <Icon src={assets.iconCaretMuted} size={13} />
            </button>
          )}
        </section>
        <span className="sr-only"><Loading>{logoutState === 'loading' ? '正在退出…' : ''}</Loading></span>
        {logoutState === 'error' && <p className="network-notice" role="alert">退出失败，请重试</p>}
        <WalletNetworkNotice state={network} />

        <h2 className="section-label">设置</h2>
        <section className="card">
          <StaticRow icon={assets.iconLanguage} tone="tint" label="语言" detail="简体中文" />
          <div className="divider" />
          <StaticRow icon={assets.iconCurrency} tone="cream" label="默认货币" detail="USD" />
          <div className="divider" />
          <DarkModeSwitch />
        </section>

        <h2 className="section-label">资金</h2>
        <section className="card">
          <button type="button" className="row" onClick={() => tab('orders')}>
            <span className="row-main">
              <RowIcon src={assets.iconClipboard} tone="tint" />
              我的订单
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
        </section>

        <h2 className="section-label">帮助</h2>
        <section className="card">
          <LinkRow icon={assets.iconBook} tone="tint" size={20} label={links.rules.title} onClick={() => setDoc(links.rules)} />
          <div className="divider" />
          <LinkRow icon={assets.iconShield} tone="wash" size={20} label={links.safety.title} onClick={() => setDoc(links.safety)} />
          <div className="divider" />
          <StaticRow icon={assets.iconSupport} tone="blush" label="联系客服" />
        </section>

        <h2 className="section-label">关于</h2>
        <section className="card">
          <LinkRow icon={assets.iconAgreement} tone="tint" label={links.terms.title} onClick={() => setDoc(links.terms)} />
          <div className="divider" />
          <LinkRow icon={assets.iconPrivacy} tone="wash" label={links.privacy.title} onClick={() => setDoc(links.privacy)} />
          <div className="divider" />
          <LinkRow icon={assets.iconWebsite} tone="cream" label="官方网站" onClick={() => openLink(links.website)} />
        </section>

        {/* Draft disclaimer copy from the current design. */}
        <p className="profile-note">
          市场预测与数字资产交易有风险，可能损失本金。
          <br />
          页面信息仅供参考，不构成投资建议。
        </p>
        <p className="profile-note">© 2026 TokenPeak · {peakVersionLabel}</p>
      </div>
      {doc && <DocSheet doc={doc} onClose={() => setDoc(null)} />}
    </Phone>
  )
}
