import { useEffect, useRef } from 'react'
import { useTonConnectModal, useTonConnectUI } from '@tonconnect/ui-react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { BackButton, Phone, PrimaryButton, WalletNetworkNotice } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import { networkLabel, useWalletNetwork } from '../network.ts'

export function ConnectScreen() {
  const { back } = useNav()
  const network = useWalletNetwork()
  const { open, close, state } = useTonConnectModal()
  const [tonConnectUI] = useTonConnectUI()
  const isConnected = network.status === 'connected'
  const wasConnected = useRef(isConnected)
  const mustDisconnect = network.status === 'mismatch' && network.isConnected
  const canChooseWallet =
    network.status === 'disconnected' || (network.status === 'mismatch' && !network.isConnected)

  useEffect(() => {
    if (!wasConnected.current && isConnected) back()
  }, [isConnected, back])

  function connect() {
    if (isConnected) back()
    else if (canChooseWallet) open()
  }

  function disconnect() {
    // SDK 先清除本地会话再通知钱包；通知失败时页面也已回到未连接状态。
    tonConnectUI.disconnect().catch(() => {})
  }

  // 钱包弹窗挂在页面之外，不随页面卸载；它打开时按 Telegram 顶栏返回，离开页面的同时关掉它。
  function leave() {
    if (state.status === 'opened') close()
    back()
  }

  return (
    <Phone
      dock={
        mustDisconnect ? (
          <PrimaryButton onClick={disconnect}>断开钱包</PrimaryButton>
        ) : (
          <PrimaryButton onClick={connect} disabled={network.status === 'invalid-config'}>
            {network.status === 'mismatch' ? '重新连接' : '连接钱包'}
          </PrimaryButton>
        )
      }
    >
      <header className="topbar topbar-nav">
        <BackButton onClick={leave} />
        <h1 className="screen-title">付款钱包</h1>
        <div className="icon-button" />
      </header>
      <div className="phone-body">
        <section className="hero">
          <div className="hero-mark">
            <Icon src={assets.tokenTon} size={60} />
          </div>
          <h2>
            连接 <span>TON</span> 钱包
          </h2>
          <p>
            通过 <span>TON Connect</span> 验证当前钱包
          </p>
        </section>
        <WalletNetworkNotice state={network} />
        <section className="card">
          <button type="button" className="row" onClick={connect} disabled={!isConnected && !canChooseWallet}>
            <span className="row-main">
              <span className="badge tint">
                <Icon src={assets.iconWallet} size={20} />
              </span>
              选择钱包
            </span>
            <span className="row-side">
              <span className="latin">TON Connect</span>
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <div className="row">
            <span className="row-main">
              <span className="badge cream">
                <Icon src={assets.iconWebsite} size={24} />
              </span>
              网络
            </span>
            <span className="row-side">
              {network.status === 'invalid-config' ? (
                '配置无效'
              ) : (
                <>
                  <span className="latin">TON</span> {networkLabel[network.target]}
                </>
              )}
            </span>
          </div>
          <div className="divider" />
          <div className="row">
            <span className="row-main">
              <span className="badge wash">
                <Icon src={assets.iconShield} size={20} />
              </span>
              验证方式
            </span>
            <span className="row-side">一次性签名</span>
          </div>
        </section>
        <p className="note">签名仅验证钱包归属，不会转账。请勿提供助记词或私钥。</p>
      </div>
    </Phone>
  )
}
