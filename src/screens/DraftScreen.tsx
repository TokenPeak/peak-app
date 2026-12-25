import { Detail, NavBar, Pair, PairName, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import { translate } from '../language.ts'

// Figma 28 / 下一轮草稿：未成交订单带入下一轮的示例草稿，不会自动提交。
export function DraftScreen() {
  const { back, tab } = useNav()

  return (
    <Phone dock={<PrimaryButton onClick={() => tab('market')}>{translate('draft.discard')}</PrimaryButton>}>
      <NavBar title={translate('draft.title')} onBack={back} />
      <div className="phone-body draft-body">
        <section className="card draft-card">
          <span className="pair-name">
            <Pair size={34} />
            <PairName />
          </span>
          <div>
            <p className="draft-price">103.00</p>
            <p className="draft-label">{translate('draft.newTarget')}</p>
          </div>
          <div className="divider full" />
          <div>
            <Detail k={translate('draft.period')} v="12:05 – 12:10 UTC" />
            <Detail k={translate('common.closesAt')} v="12:09:50 UTC" />
          </div>
        </section>
        <section className="card card-rows">
          <Detail k={translate('draft.lastTarget')} v="100.00 USDT" />
          <Detail k={translate('draft.direction')} v={translate('common.up')} tone="up" />
          <Detail k={translate('draft.amount')} v="100.00 USDT" />
        </section>
        <p className="fine">{translate('draft.note')}</p>
      </div>
    </Phone>
  )
}
