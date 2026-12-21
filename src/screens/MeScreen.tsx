import { useEffect, useRef, useState } from 'react'
import { apiConfig } from '../api/apiConfig.ts'
import { ping } from '../api/memberApi.ts'
import { sampleAddress } from '../sample.ts'
import type { Wallets } from '../tonProof.ts'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { InfoButton, Lockup, NetworkTag, Phone, TabBar, WalletNetworkNotice } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import { networkLabel, useWalletNetwork } from '../network.ts'
import { getTelegramUser } from '../telegram.ts'
import { currentTheme, useSetTheme } from '../theme.ts'

declare const peakVersionLabel: string

function shortAddress(address: string) {
  if (address.length <= 12) return address
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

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

function ServiceCheck() {
  const [state, setState] = useState<'idle' | 'loading' | 'responded' | 'error'>('idle')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function checkService() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setState('loading')
    const result = await ping(apiConfig, controller.signal)
    if (controller.signal.aborted) return
    request.current = null
    setState(result === 'responded' ? result : 'error')
  }

  const isBusy = state === 'loading'
  const notice = { idle: '', loading: '检查中…', responded: '服务已响应', error: '未收到正常响应，可重试' }
  return (
    <button type="button" className="row" disabled={isBusy} aria-busy={isBusy} onClick={checkService}>
      <span className="row-main">检查服务连接</span>
      <span className="row-side" role="status">{notice[state]}</span>
    </button>
  )
}

function MemberAddress({ wallets, onClick }: { wallets: Wallets | null; onClick: () => void }) {
  const address = wallets?.payment
  return (
    <button
      type="button"
      className="address-chip"
      aria-label={address ? `付款钱包地址 ${address}` : '查看钱包'}
      onClick={onClick}
    >
      <Icon src={assets.tokenTon} size={19} />
      {address ? shortAddress(address) : wallets ? '未绑定付款钱包' : '查看钱包'}
      <Icon src={assets.iconCaretMuted} size={13} />
    </button>
  )
}

function receivingLabel(wallets: Wallets | null) {
  if (!wallets) return '查看'
  return wallets.receiving ? shortAddress(wallets.receiving) : '未绑定'
}

/** 头像和名称取自 Telegram 启动数据（有会员时名称用会员昵称）；Telegram 之外显示默认头像和“昵称”。 */
export function MeScreen({ member }: { member?: { nickname: string; wallets: Wallets | null } }) {
  const { push, tab } = useNav()
  const network = useWalletNetwork()
  const telegramUser = getTelegramUser()
  const [hasPhotoError, setHasPhotoError] = useState(false)
  const photo = hasPhotoError ? '' : telegramUser?.photo
  const nickname = member?.nickname || telegramUser?.name
  // 只有网络与目标一致的钱包才显示真实地址，否则回到示例地址。
  const address = network.status === 'connected' ? network.address : ''
  const sampleWalletAddress = sampleAddress.join('')
  const walletAddress = address || sampleWalletAddress
  const openRules = () => push({ kind: 'rules' })
  const openWallets = () => push({ kind: 'payout' })

  return (
    <Phone dock={<TabBar current={null} />}>
      <header className="topbar">
        <Lockup />
        <InfoButton onClick={openRules} />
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
          ) : (
            <Icon src={assets.avatar} size={64} />
          )}
          <h1><span className="sr-only">我的设置，</span>{nickname ? <bdi>{nickname}</bdi> : '昵称'}</h1>
          {member ? <MemberAddress wallets={member.wallets} onClick={openWallets} /> : <button
            type="button"
            className="address-chip"
            aria-label={
              network.status === 'connected'
                ? `钱包地址 ${walletAddress}，TON ${networkLabel[network.target]}`
                : `示例钱包地址 ${walletAddress}`
            }
            onClick={openWallets}
          >
            <Icon src={assets.tokenTon} size={19} />
            {shortAddress(walletAddress)}
            {network.status === 'connected' && <NetworkTag network={network.target} />}
            <Icon src={assets.iconCaretMuted} size={13} />
          </button>}
        </section>
        <WalletNetworkNotice state={network} />

        <h2 className="section-label">设置</h2>
        <section className="card">
          <StaticRow icon={assets.iconLanguage} tone="tint" label="语言" detail="简体中文" />
          <div className="divider" />
          <StaticRow icon={assets.iconCurrency} tone="cream" label="默认货币" detail="USD" />
          <DarkModeSwitch />
        </section>

        <h2 className="section-label">资金</h2>
        <section className="card">
          <button type="button" className="row" onClick={openWallets}>
            <span className="row-main">
              <RowIcon src={assets.iconWalletGreen} tone="wash" size={20} />
              收款钱包
            </span>
            <span className="row-side">
              {member ? receivingLabel(member.wallets) : '同付款地址'}
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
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
          <button type="button" className="row" onClick={openRules}>
            <span className="row-main">
              <RowIcon src={assets.iconBook} tone="tint" size={20} />
              预测规则
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <button type="button" className="row" onClick={openRules}>
            <span className="row-main">
              <RowIcon src={assets.iconShield} tone="wash" size={20} />
              安全与费用
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <StaticRow icon={assets.iconSupport} tone="blush" label="联系客服" />
        </section>

        <h2 className="section-label">关于</h2>
        <section className="card">
          <StaticRow icon={assets.iconAgreement} tone="tint" label="用户协议" />
          <div className="divider" />
          <StaticRow icon={assets.iconPrivacy} tone="wash" label="隐私政策" />
          <div className="divider" />
          <StaticRow icon={assets.iconWebsite} tone="cream" label="官方网站" />
          {member && <><div className="divider" /><ServiceCheck /></>}
        </section>

        {/* Draft disclaimer copy from the current design. */}
        <p className="profile-note">
          市场预测与数字资产交易有风险，可能损失本金。
          <br />
          页面信息仅供参考，不构成投资建议。
        </p>
        <p className="profile-note">© 2026 TokenPeak · {peakVersionLabel}</p>
      </div>
    </Phone>
  )
}
