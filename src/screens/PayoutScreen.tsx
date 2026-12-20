import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { BackButton, InfoButton, NetworkTag, Phone, PrimaryButton, WalletNetworkNotice } from '../ui/chrome.tsx'
import { sampleAddress } from '../sample.ts'
import { useNav } from '../nav.tsx'
import { useWalletNetwork } from '../network.ts'

export function PayoutScreen() {
  const { back, push } = useNav()
  const network = useWalletNetwork()
  // 只有网络与目标一致的钱包才作为收款地址显示，否则回到示例地址。
  const address = network.status === 'connected' ? network.address : ''
  const lines = address
    ? [address.slice(0, Math.ceil(address.length / 2)), address.slice(Math.ceil(address.length / 2))]
    : sampleAddress

  return (
    <Phone dock={<PrimaryButton onClick={back}>完成</PrimaryButton>}>
      <header className="topbar topbar-nav">
        <BackButton onClick={back} />
        <h1 className="screen-title">收款钱包</h1>
        <InfoButton onClick={() => push({ kind: 'rules' })} />
      </header>
      <div className="phone-body">
        <WalletNetworkNotice state={network} />
        <h2 className="section-label">当前收款地址</h2>
        <section className="card card-pad">
          <div className="wallet-head">
            <span className="wallet-name">
              <Icon src={assets.tokenTon} size={32} />
              付款钱包
              {network.status === 'connected' && <NetworkTag network={network.target} />}
            </span>
            <Icon src={assets.iconCheck} size={25} />
          </div>
          <p className="address-block">
            {lines[0]}
            <br />
            {lines[1]}
          </p>
        </section>
        <section className="card">
          <button type="button" className="row" onClick={() => push({ kind: 'verify' })}>
            <span className="row-main">
              <span className="badge tint">
                <Icon src={assets.iconLink} size={20} />
              </span>
              添加收款钱包
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
        </section>
        <h2 className="section-label">收款规则</h2>
        <section className="card card-pad">
          <div className="detail">
            <span className="k">押中本金与收益</span>
            <span className="v zh">收款钱包</span>
          </div>
          <div className="detail">
            <span className="k">未成交或退款</span>
            <span className="v zh">付款钱包</span>
          </div>
          <div className="detail">
            <span className="k">已受理的订单</span>
            <span className="v zh">地址不变</span>
          </div>
        </section>
        <p className="fine">
          仅支持本人控制的 <span>TON</span> 钱包。
        </p>
      </div>
    </Phone>
  )
}
