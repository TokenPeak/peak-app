import { BackButton, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'

const rounds = [
  ['12:00:00', '锁定目标价'],
  ['12:04:50', '封盘，停止接单'],
  ['12:05:00', '取消结束价，开始下一轮'],
  ['12:05:05', '预计结算'],
]

export function RulesScreen() {
  const { back } = useNav()

  return (
    <Phone dock={<PrimaryButton onClick={back}>知道了</PrimaryButton>}>
      <header className="topbar topbar-nav">
        <BackButton onClick={back} />
        <h1 className="screen-title">预测规则</h1>
        <div className="icon-button" />
      </header>
      <div className="phone-body">
        <section className="card card-pad">
          <h2 className="rule-title">五分钟，判断涨跌</h2>
          <p className="rule-copy">比较结束价与本轮目标价。中途加入时，目标价和到期时间保持不变。</p>
        </section>
        <h2 className="section-label">一轮时间（UTC）</h2>
        <section className="card card-pad">
          {rounds.map(([time, label]) => (
            <div className="detail" key={time}>
              <span className="time">{time}</span>
              <span className="v zh">{label}</span>
            </div>
          ))}
        </section>
        <h2 className="section-label">收益与风险</h2>
        <section className="card card-pad stack">
          <div>
            <h2>押中后如何结算？</h2>
            <p className="rule-copy">
              返还本金，按赢方本金占比分配输方资金。平台按全轮毛收益收取 <span>1%</span>，网络费另计。
            </p>
          </div>
          <div>
            <h2>押错、平局或作废呢？</h2>
            <p className="rule-copy">押错损失本金。平局、单边或作废时，本金原路退回，不收平台费。</p>
          </div>
        </section>
      </div>
    </Phone>
  )
}
