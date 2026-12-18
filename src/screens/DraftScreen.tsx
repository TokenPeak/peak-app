import { Detail, NavBar, Pair, PairName, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'

// Figma 28 / 下一轮草稿：未成交订单带入下一轮的示例草稿，不会自动提交。
export function DraftScreen() {
  const { back, tab } = useNav()

  return (
    <Phone dock={<PrimaryButton onClick={() => tab('market')}>放弃草稿</PrimaryButton>}>
      <NavBar title="下一轮" onBack={back} />
      <div className="phone-body draft-body">
        <section className="card draft-card">
          <span className="pair-name">
            <Pair size={34} />
            <PairName />
          </span>
          <div>
            <p className="draft-price">103.00</p>
            <p className="draft-label">新目标价（USDT）</p>
          </div>
          <div className="divider full" />
          <div>
            <Detail k="起止时间" v="12:05 – 12:10 UTC" />
            <Detail k="封盘时间" v="12:09:50 UTC" />
          </div>
        </section>
        <section className="card card-rows">
          <Detail k="上一轮目标价" v="100.00 USDT" />
          <Detail k="方向" v="看涨" tone="up" />
          <Detail k="草稿金额" v="100.00 USDT" />
        </section>
        <p className="fine">上一轮未成交。草稿不会自动提交，请重新核对目标价、可用余额和费用。</p>
      </div>
    </Phone>
  )
}
