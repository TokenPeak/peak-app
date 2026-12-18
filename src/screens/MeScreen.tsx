import { useTonAddress } from '@tonconnect/ui-react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { InfoButton, Lockup, Phone, TabBar } from '../ui/chrome.tsx'
import { sampleBalance } from '../sample.ts'
import { useNav } from '../nav.tsx'

function shortAddress(address: string) {
  if (address.length <= 10) return address
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export function MeScreen() {
  const { push, tab } = useNav()
  const address = useTonAddress()
  const openRules = () => push({ kind: 'rules' })

  return (
    <Phone dock={<TabBar current="me" />}>
      <header className="topbar">
        <Lockup />
        <InfoButton onClick={openRules} />
      </header>
      <div className="phone-body">
        <section className="balance">
          <p className="balance-label">
            <Icon src={assets.tokenUsdt} size={24} />
            可用余额
          </p>
          <p className="balance-value">
            <strong>{sampleBalance}</strong>
            <span>USDT</span>
          </p>
          <button type="button" className="address-chip" onClick={() => push({ kind: 'payout' })}>
            <Icon src={assets.tokenTon} size={19} />
            {address ? shortAddress(address) : '未连接'}
            <Icon src={assets.iconCaretMuted} size={13} />
          </button>
        </section>

        <h2 className="section-label">资金</h2>
        <section className="card">
          <button type="button" className="row" onClick={() => push({ kind: 'connect' })}>
            <span className="row-main">
              <span className="badge tint">
                <Icon src={assets.iconWallet} size={20} />
              </span>
              付款钱包
            </span>
            <span className="row-side">
              <span className="latin">TON</span>
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <button type="button" className="row" onClick={() => push({ kind: 'payout' })}>
            <span className="row-main">
              <span className="badge wash">
                <Icon src={assets.iconArrowDown} size={20} />
              </span>
              收款钱包
            </span>
            <span className="row-side">
              同付款地址
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <button type="button" className="row" onClick={() => tab('orders')}>
            <span className="row-main">
              <span className="badge soft">
                <Icon src={assets.iconReceipt} size={20} />
              </span>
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
              <span className="badge tint">
                <Icon src={assets.iconBook} size={20} />
              </span>
              预测规则
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
          <div className="divider" />
          <button type="button" className="row" onClick={openRules}>
            <span className="row-main">
              <span className="badge wash">
                <Icon src={assets.iconShield} size={20} />
              </span>
              安全与费用
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
        </section>
      </div>
    </Phone>
  )
}
