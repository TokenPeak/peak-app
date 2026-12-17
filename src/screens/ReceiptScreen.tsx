import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { BackButton, InfoButton, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'

export function ReceiptScreen() {
  const { push, tab } = useNav()
  const done = () => tab('orders')

  return (
    <Phone dock={<PrimaryButton onClick={done}>完成</PrimaryButton>}>
      <header className="topbar topbar-nav">
        <BackButton onClick={done} />
        <h1 className="screen-title">收款凭证</h1>
        <InfoButton onClick={() => push({ kind: 'rules' })} />
      </header>
      <div className="phone-body">
        <section className="receipt-hero">
          <div className="receipt-badge">
            <span>
              <Icon src={assets.iconCheckLg} size={34} />
            </span>
          </div>
          <p className="receipt-status">
            已到账<span> · 收到</span>
          </p>
          <p className="receipt-amount">
            119.80<span>USDT</span>
          </p>
          <p className="profit">净收益&nbsp;&nbsp;+19.80 USDT</p>
        </section>
        <section className="card">
          <div className="pair-row">
            <span className="pair-name">
              <span className="pair">
                <img className="dot" src={assets.pairDot} alt="" width={27} height={27} />
                <img className="usdt" src={assets.tokenUsdt} alt="" width={24} height={24} />
                <img className="sol" src={assets.tokenSol} alt="" width={24} height={24} />
              </span>
              SOL<i> / </i>USDT
            </span>
            <span className="pill">
              <Icon src={assets.iconArrowUp} size={15} />
              看涨
            </span>
          </div>
          <div className="divider" />
          <div className="detail">
            <span className="k">轮次（UTC）</span>
            <span className="v">12:00 – 12:05</span>
          </div>
          <div className="detail">
            <span className="k">目标价</span>
            <span className="v">100.00 USDT</span>
          </div>
          <div className="detail">
            <span className="k">结束价</span>
            <span className="v">103.00 USDT</span>
          </div>
        </section>
        <section className="card">
          <div className="detail">
            <span className="k">网络</span>
            <span className="v">TON</span>
          </div>
          <div className="detail">
            <span className="k">收款钱包</span>
            <span className="v">UQBu…0LqT</span>
          </div>
          <div className="detail">
            <span className="k">到账时间</span>
            <span className="v">12:05:09 UTC</span>
          </div>
          <div className="detail">
            <span className="k">交易哈希</span>
            <span className="v">02cf…b7a0</span>
          </div>
        </section>
      </div>
    </Phone>
  )
}
