import { useState } from 'react'
import { DocSheet, InfoButton, Pair, Phone, TabBar } from '../ui/chrome.tsx'
import type { Tone } from '../ui/chrome.tsx'
import { links } from '../links.ts'
import { useNav } from '../nav.tsx'
import type { OrderId } from '../routes.ts'

type OrderRow = { id: OrderId; time: string; amount: string; status: string; tone: Tone }

// Figma 10 / 我的订单 的示例订单。
const sampleActive: OrderRow[] = [{ id: 'accepted', time: '12:00 – 12:05', amount: '100.00', status: '已受理', tone: 'brand' }]
const sampleHistory: OrderRow[] = [
  { id: 'missed', time: '12:00 – 12:05', amount: '100.00', status: '未成交', tone: 'muted' },
  { id: 'pending', time: '11:55 – 12:00', amount: '100.00', status: '待核对', tone: 'warn' },
  { id: 'claimable', time: '11:50 – 11:55', amount: '119.80', status: '可补领', tone: 'brand' },
  { id: 'refunded', time: '11:45 – 11:50', amount: '100.00', status: '已退款', tone: 'muted' },
  { id: 'receipt', time: '昨日 12:00', amount: '119.80', status: '已到账', tone: 'up' },
]

function OrderList({ label, rows }: { label: string; rows: OrderRow[] }) {
  const { push } = useNav()
  return (
    <section className="card list" aria-label={label}>
      {rows.map((row, index) => (
        <div key={row.id}>
          {index > 0 && <div className="list-divider order" />}
          <button type="button" className="order-row" onClick={() => push({ kind: 'order', id: row.id })}>
            <Pair size={34} />
            <span className="order-main">
              <b>SOL / USDT</b>
              <small>{row.time}</small>
            </span>
            <span className="order-side">
              <b>{row.amount} USDT</b>
              <small>
                <span className="tone-up">看涨</span>
                <span className={`tone-${row.tone}`}>{row.status}</span>
              </small>
            </span>
          </button>
        </div>
      ))}
    </section>
  )
}

export function OrdersScreen() {
  const [isReadingRules, setIsReadingRules] = useState(false)

  return (
    <Phone dock={<TabBar current="orders" />}>
      <header className="topbar title-bar">
        <h1>订单</h1>
        <span className="title-side">
          <span>UTC</span>
          <InfoButton onClick={() => setIsReadingRules(true)} />
        </span>
      </header>
      <div className="phone-body orders-body">
        <h2 className="section-label">进行中</h2>
        <OrderList label="进行中" rows={sampleActive} />
        <h2 className="section-label">其他订单</h2>
        <OrderList label="其他订单" rows={sampleHistory} />
      </div>
      {isReadingRules && <DocSheet doc={links.rules} onClose={() => setIsReadingRules(false)} />}
    </Phone>
  )
}
