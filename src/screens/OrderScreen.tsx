import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Detail, NavBar, Pair, PairName, Phone, PrimaryButton, SidePill } from '../ui/chrome.tsx'
import type { Side, Tone } from '../ui/chrome.tsx'
import { getLinks } from '../links.ts'
import { useNav } from '../nav.tsx'
import { openLink } from '../telegram.ts'
import type { OrderId, Screen } from '../routes.ts'
import { translate } from '../language.ts'

type Row = { k: string; v: string; tone?: Tone }

type OrderView = {
  title: string
  badge: 'tint' | 'wash' | 'cream' | 'hair'
  icon: string
  iconSize?: number
  status: string
  statusTone: Tone
  label: string
  amount: string
  sub: string
  subTone?: 'up' | 'down'
  side: Side
  round: Row[]
  bill: Row[]
  foot?: string
  action: { label: string; to: Screen; tint?: boolean }
}

// 以下全部为 Figma 画板中的示例数据（sample），不是真实订单。写成函数，渲染时才按当前语言取文字。
const sampleWallet = 'UQBu…0LqT'
const roundOpen = (): Row[] => [
  { k: translate('order.roundUtc'), v: '12:00 – 12:05' },
  { k: translate('common.target'), v: '100.00 USDT' },
  { k: translate('common.finalPriceAt'), v: '12:05:00 UTC' },
]
const roundEnded = (time = '12:00 – 12:05'): Row[] => [
  { k: translate('order.roundUtc'), v: time },
  { k: translate('common.target'), v: '100.00 USDT' },
  { k: translate('common.finalPrice'), v: '103.00 USDT' },
]
const acceptedBill = (id: string): Row[] => [
  { k: translate('order.id'), v: id },
  { k: translate('order.payoutWallet'), v: sampleWallet },
  { k: translate('common.closesAt'), v: '12:04:50 UTC' },
]
const payout = (status: Row): Row[] => [
  { k: translate('order.stake'), v: '100.00 USDT' },
  { k: translate('order.grossProfit'), v: '20.00 USDT' },
  { k: translate('common.fee'), v: '0.20 USDT' },
  status,
]
const toOrders: Screen = { kind: 'tab', tab: 'orders' }

const accepted = (side: Side, id: string): OrderView => ({
  title: translate('order.details'),
  badge: 'tint',
  icon: assets.iconCheckBrand,
  status: translate('order.accepted'),
  statusTone: 'brand',
  label: translate('order.amount'),
  amount: '100.00',
  sub: translate('order.acceptedAt', { time: '12:03:00 UTC' }),
  side,
  round: roundOpen(),
  bill: acceptedBill(id),
  foot: translate('order.acceptedNote'),
  action: { label: translate('order.viewMarket'), tint: true, to: { kind: 'round', phase: side === 'up' ? 'closed' : 'closed-down' } },
})

const confirming = (side: Side, id: string): OrderView => ({
  ...accepted(side, id),
  icon: assets.iconHourglass,
  iconSize: 40,
  status: translate('order.confirming'),
  sub: translate('order.confirmingNote'),
  action: { label: translate('order.mine'), tint: true, to: toOrders },
})

const reviewing = (status: string, round: Row[], id: string): OrderView => ({
  title: translate('order.details'),
  badge: 'cream',
  icon: assets.iconClockWarn,
  status,
  statusTone: 'warn',
  label: translate('order.amount'),
  amount: '100.00',
  sub: translate('order.reviewNote'),
  side: 'up',
  round: [...round, { k: translate('common.finalPrice'), v: translate('order.inReview') }],
  bill: [
    { k: translate('order.id'), v: id },
    { k: translate('order.payoutWallet'), v: sampleWallet },
    { k: translate('order.reviewReason'), v: translate('order.boundaryQuote') },
  ],
  foot: translate('order.reviewFoot'),
  action: { label: translate('order.mine'), tint: true, to: toOrders },
})

const paid = (paidAt: string, hash: string, round: Row[]): OrderView => ({
  title: translate('order.receipt'),
  badge: 'wash',
  icon: assets.iconCheckLg,
  status: translate('order.paid'),
  statusTone: 'up',
  label: translate('order.received'),
  amount: '119.80',
  sub: translate('order.netProfit', { amount: '+19.80 USDT' }),
  subTone: 'up',
  side: 'up',
  round,
  bill: [
    { k: translate('common.network'), v: 'TON' },
    { k: translate('order.payoutWallet'), v: sampleWallet },
    { k: translate('order.paidAt'), v: paidAt },
    { k: translate('order.hash'), v: hash },
  ],
  action: { label: translate('common.done'), to: toOrders },
})

const makeOrders = (): Record<OrderId, OrderView> => ({
  accepted: accepted('up', 'PK-1200-0428'),
  'accepted-down': accepted('down', 'PK-1200-0429'),
  signed: confirming('up', 'PK-1200-0428'),
  confirming: confirming('down', 'PK-1200-0429'),
  settled: {
    title: translate('order.details'),
    badge: 'wash',
    icon: assets.iconCheckLg,
    status: translate('order.settled'),
    statusTone: 'up',
    label: translate('order.payout'),
    amount: '119.80',
    sub: translate('order.netProfit', { amount: '+19.80 USDT' }),
    subTone: 'up',
    side: 'up',
    round: roundEnded(),
    bill: payout({ k: translate('order.payment'), v: translate('order.sending'), tone: 'brand' }),
    foot: translate('order.sendingNote'),
    action: { label: translate('order.viewReceipt'), to: { kind: 'order', id: 'receipt' } },
  },
  lost: {
    title: translate('order.details'),
    badge: 'hair',
    icon: assets.iconXCircle,
    iconSize: 40,
    status: translate('order.lost'),
    statusTone: 'muted',
    label: translate('order.payout'),
    amount: '0.00',
    sub: translate('order.netLoss', { amount: '−100.00 USDT' }),
    subTone: 'down',
    side: 'down',
    round: roundEnded(),
    bill: [
      { k: translate('order.stake'), v: '100.00 USDT' },
      { k: translate('order.grossProfit'), v: '0.00 USDT' },
      { k: translate('common.fee'), v: '0.00 USDT' },
      { k: translate('order.payment'), v: translate('order.nothingDue'), tone: 'muted' },
    ],
    action: { label: translate('common.done'), to: toOrders },
  },
  receipt: paid('12:05:09 UTC', '02cf…b7a0', roundEnded()),
  pending: reviewing(translate('order.pending'), [{ k: translate('order.roundUtc'), v: '11:55 – 12:00' }, { k: translate('common.target'), v: '100.00 USDT' }], 'PK-1155-0318'),
  review: reviewing(translate('order.checkingPrice'), roundOpen().slice(0, 2), 'PK-1200-0428'),
  missed: {
    title: translate('order.details'),
    badge: 'cream',
    icon: assets.iconClockWarn,
    status: translate('order.missed'),
    statusTone: 'warn',
    label: translate('order.refunding'),
    amount: '100.00',
    sub: translate('order.missedReason'),
    side: 'up',
    round: [
      { k: translate('order.roundUtc'), v: '12:00 – 12:05' },
      { k: translate('order.checkedAt'), v: '12:04:50 UTC' },
      { k: translate('order.deadline'), v: '12:04:50 UTC' },
    ],
    bill: [
      { k: translate('order.id'), v: 'PK-1200-0432' },
      { k: translate('order.refundWallet'), v: sampleWallet },
      { k: translate('common.fee'), v: '0.00 USDT' },
    ],
    foot: translate('order.missedNote'),
    action: { label: translate('order.viewNextRound'), to: { kind: 'draft' } },
  },
  refunded: {
    title: translate('order.receipt'),
    badge: 'tint',
    icon: assets.iconRefund,
    status: translate('order.refunded'),
    statusTone: 'brand',
    label: translate('order.refundedTo'),
    amount: '100.00',
    sub: translate('order.voidNote'),
    side: 'up',
    round: [
      { k: translate('order.roundUtc'), v: '11:45 – 11:50' },
      { k: translate('common.target'), v: '100.00 USDT' },
      { k: translate('common.finalPrice'), v: translate('order.noQuote') },
    ],
    bill: [
      { k: translate('common.network'), v: 'TON' },
      { k: translate('order.paymentWallet'), v: sampleWallet },
      { k: translate('order.paidAt'), v: '11:50:11 UTC' },
      { k: translate('order.hash'), v: 'af81…aaf4' },
    ],
    action: { label: translate('common.done'), to: toOrders },
  },
  claimable: {
    title: translate('order.details'),
    badge: 'tint',
    icon: assets.iconWallet,
    status: translate('order.toClaim'),
    statusTone: 'brand',
    label: translate('order.payout'),
    amount: '119.80',
    sub: translate('order.netProfit', { amount: '+19.80 USDT' }),
    subTone: 'up',
    side: 'up',
    round: roundEnded('11:50 – 11:55'),
    bill: payout({ k: translate('order.payment'), v: translate('order.unpaid'), tone: 'brand' }),
    foot: translate('order.claimNote'),
    // 静态版本只跳转到“补领到账”示例页，不发起领取交易。
    action: { label: translate('order.claim'), to: { kind: 'order', id: 'claimed' } },
  },
  claimed: paid('12:06:12 UTC', '903d…51aa', roundEnded('11:50 – 11:55')),
})

export function OrderScreen({ id }: { id: OrderId }) {
  const { push, tab } = useNav()
  const order = makeOrders()[id]
  const { action } = order

  return (
    <Phone
      dock={
        <PrimaryButton tone={action.tint ? 'tint' : 'brand'} onClick={() => push(action.to)}>
          {action.label}
        </PrimaryButton>
      }
    >
      <NavBar title={order.title} onBack={() => tab('orders')} onInfo={() => openLink(getLinks().rules)} />
      <div className="phone-body result-body">
        <section className="result" role="status">
          <span className="result-badge">
            <span className={order.badge}>
              <Icon src={order.icon} size={order.iconSize ?? 34} />
            </span>
          </span>
          <p className="result-status">
            <span className={`tone-${order.statusTone}`}>{order.status}</span> · {order.label}
          </p>
          <p className="result-amount">
            {order.amount}
            <span>USDT</span>
          </p>
          <p className={order.subTone ? `result-sub tone-${order.subTone}` : 'result-sub'}>{order.sub}</p>
        </section>
        <section className="card card-rows" aria-label={translate('order.round')}>
          <div className="pair-row">
            <span className="pair-name">
              <Pair />
              <PairName />
            </span>
            <SidePill side={order.side} />
          </div>
          <div className="divider full" />
          {order.round.map((row) => (
            <Detail key={row.k} {...row} />
          ))}
        </section>
        <section className="card card-rows" aria-label={translate('order.bill')}>
          {order.bill.map((row) => (
            <Detail key={row.k} {...row} />
          ))}
        </section>
        {order.foot && <p className="fine center">{order.foot}</p>}
      </div>
    </Phone>
  )
}
