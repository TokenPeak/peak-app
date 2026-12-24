import { useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Detail, DocSheet, NavBar, Pair, PairName, Phone, PrimaryButton, SidePill } from '../ui/chrome.tsx'
import type { Side, Tone } from '../ui/chrome.tsx'
import { links } from '../links.ts'
import { useNav } from '../nav.tsx'
import type { OrderId, Screen } from '../routes.ts'

type Row = { k: string; v: string; tone?: Tone }

type OrderView = {
  title: '订单详情' | '收款凭证'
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

// 以下全部为 Figma 画板中的示例数据（sample），不是真实订单。
const sampleWallet = 'UQBu…0LqT'
const roundOpen: Row[] = [
  { k: '轮次（UTC）', v: '12:00 – 12:05' },
  { k: '目标价', v: '100.00 USDT' },
  { k: '到期取价', v: '12:05:00 UTC' },
]
const roundEnded = (time = '12:00 – 12:05'): Row[] => [
  { k: '轮次（UTC）', v: time },
  { k: '目标价', v: '100.00 USDT' },
  { k: '结束价', v: '103.00 USDT' },
]
const acceptedBill = (id: string): Row[] => [
  { k: '订单编号', v: id },
  { k: '收款钱包', v: sampleWallet },
  { k: '封盘时间', v: '12:04:50 UTC' },
]
const payout = (status: Row): Row[] => [
  { k: '下单本金', v: '100.00 USDT' },
  { k: '毛收益', v: '20.00 USDT' },
  { k: '手续费', v: '0.20 USDT' },
  status,
]
const progressNote = '关闭页面后，可从订单查看最新进度。'
const toOrders: Screen = { kind: 'tab', tab: 'orders' }

const accepted = (side: Side, id: string): OrderView => ({
  title: '订单详情',
  badge: 'tint',
  icon: assets.iconCheckBrand,
  status: '已受理',
  statusTone: 'brand',
  label: '订单金额',
  amount: '100.00',
  sub: '受理时间 12:03:00 UTC',
  side,
  round: roundOpen,
  bill: acceptedBill(id),
  foot: progressNote,
  action: { label: '查看行情', tint: true, to: { kind: 'round', phase: side === 'up' ? 'closed' : 'closed-down' } },
})

const confirming = (side: Side, id: string): OrderView => ({
  ...accepted(side, id),
  icon: assets.iconHourglass,
  iconSize: 40,
  status: '链上确认中',
  sub: '已提交签名，请勿重复下单',
  action: { label: '我的订单', tint: true, to: toOrders },
})

const reviewing = (status: string, round: Row[], id: string): OrderView => ({
  title: '订单详情',
  badge: 'cream',
  icon: assets.iconClockWarn,
  status,
  statusTone: 'warn',
  label: '订单金额',
  amount: '100.00',
  sub: '核对完成前，款项保留在原资金池',
  side: 'up',
  round: [...round, { k: '结束价', v: '核对中' }],
  bill: [
    { k: '订单编号', v: id },
    { k: '收款钱包', v: sampleWallet },
    { k: '核对事项', v: '边界报价' },
  ],
  foot: '若确认缺少有效报价，将原路退还本金。',
  action: { label: '我的订单', tint: true, to: toOrders },
})

const paid = (paidAt: string, hash: string, round: Row[]): OrderView => ({
  title: '收款凭证',
  badge: 'wash',
  icon: assets.iconCheckLg,
  status: '已到账',
  statusTone: 'up',
  label: '收到',
  amount: '119.80',
  sub: '净收益  +19.80 USDT',
  subTone: 'up',
  side: 'up',
  round,
  bill: [
    { k: '网络', v: 'TON' },
    { k: '收款钱包', v: sampleWallet },
    { k: '到账时间', v: paidAt },
    { k: '交易哈希', v: hash },
  ],
  action: { label: '完成', to: toOrders },
})

const orders: Record<OrderId, OrderView> = {
  accepted: accepted('up', 'PK-1200-0428'),
  'accepted-down': accepted('down', 'PK-1200-0429'),
  signed: confirming('up', 'PK-1200-0428'),
  confirming: confirming('down', 'PK-1200-0429'),
  settled: {
    title: '订单详情',
    badge: 'wash',
    icon: assets.iconCheckLg,
    status: '已结算',
    statusTone: 'up',
    label: '应收金额',
    amount: '119.80',
    sub: '净收益  +19.80 USDT',
    subTone: 'up',
    side: 'up',
    round: roundEnded(),
    bill: payout({ k: '支付状态', v: '派发中', tone: 'brand' }),
    foot: '资金已在派发，实际到账以钱包记录为准。',
    action: { label: '查看收款', to: { kind: 'order', id: 'receipt' } },
  },
  lost: {
    title: '订单详情',
    badge: 'hair',
    icon: assets.iconXCircle,
    iconSize: 40,
    status: '未押中',
    statusTone: 'muted',
    label: '应收金额',
    amount: '0.00',
    sub: '净亏损  −100.00 USDT',
    subTone: 'down',
    side: 'down',
    round: roundEnded(),
    bill: [
      { k: '下单本金', v: '100.00 USDT' },
      { k: '毛收益', v: '0.00 USDT' },
      { k: '手续费', v: '0.00 USDT' },
      { k: '支付状态', v: '无应付款', tone: 'muted' },
    ],
    action: { label: '完成', to: toOrders },
  },
  receipt: paid('12:05:09 UTC', '02cf…b7a0', roundEnded()),
  pending: reviewing('待核对', [{ k: '轮次（UTC）', v: '11:55 – 12:00' }, { k: '目标价', v: '100.00 USDT' }], 'PK-1155-0318'),
  review: reviewing('正在核对价格', roundOpen.slice(0, 2), 'PK-1200-0428'),
  missed: {
    title: '订单详情',
    badge: 'cream',
    icon: assets.iconClockWarn,
    status: '未成交',
    statusTone: 'warn',
    label: '退款中',
    amount: '100.00',
    sub: '到达合约时已封盘',
    side: 'up',
    round: [
      { k: '轮次（UTC）', v: '12:00 – 12:05' },
      { k: '受理检查时间', v: '12:04:50 UTC' },
      { k: '截止时间', v: '12:04:50 UTC' },
    ],
    bill: [
      { k: '订单编号', v: 'PK-1200-0432' },
      { k: '退款钱包', v: sampleWallet },
      { k: '手续费', v: '0.00 USDT' },
    ],
    foot: '可带入下轮草稿，原订单不会自动续投。',
    action: { label: '查看下一轮', to: { kind: 'draft' } },
  },
  refunded: {
    title: '收款凭证',
    badge: 'tint',
    icon: assets.iconRefund,
    status: '已退款',
    statusTone: 'brand',
    label: '原路退回',
    amount: '100.00',
    sub: '本轮作废，免手续费',
    side: 'up',
    round: [
      { k: '轮次（UTC）', v: '11:45 – 11:50' },
      { k: '目标价', v: '100.00 USDT' },
      { k: '结束价', v: '无有效报价' },
    ],
    bill: [
      { k: '网络', v: 'TON' },
      { k: '原付款钱包', v: sampleWallet },
      { k: '到账时间', v: '11:50:11 UTC' },
      { k: '交易哈希', v: 'af81…aaf4' },
    ],
    action: { label: '完成', to: toOrders },
  },
  claimable: {
    title: '订单详情',
    badge: 'tint',
    icon: assets.iconWallet,
    status: '待领取',
    statusTone: 'brand',
    label: '应收金额',
    amount: '119.80',
    sub: '净收益  +19.80 USDT',
    subTone: 'up',
    side: 'up',
    round: roundEnded('11:50 – 11:55'),
    bill: payout({ k: '支付状态', v: '已确认未付', tone: 'brand' }),
    foot: '仅可领取至下单时确认的收款钱包。',
    // 静态版本只跳转到“补领到账”示例页，不发起领取交易。
    action: { label: '领取至原收款钱包', to: { kind: 'order', id: 'claimed' } },
  },
  claimed: paid('12:06:12 UTC', '903d…51aa', roundEnded('11:50 – 11:55')),
}

export function OrderScreen({ id }: { id: OrderId }) {
  const { push, tab } = useNav()
  const [isReadingRules, setIsReadingRules] = useState(false)
  const order = orders[id]
  const { action } = order

  return (
    <Phone
      dock={
        <PrimaryButton tone={action.tint ? 'tint' : 'brand'} onClick={() => push(action.to)}>
          {action.label}
        </PrimaryButton>
      }
    >
      <NavBar title={order.title} onBack={() => tab('orders')} onInfo={() => setIsReadingRules(true)} />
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
        <section className="card card-rows" aria-label="轮次">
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
        <section className="card card-rows" aria-label="账单">
          {order.bill.map((row) => (
            <Detail key={row.k} {...row} />
          ))}
        </section>
        {order.foot && <p className="fine center">{order.foot}</p>}
      </div>
      {isReadingRules && <DocSheet doc={links.rules} onClose={() => setIsReadingRules(false)} />}
    </Phone>
  )
}
