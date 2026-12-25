import { InfoButton, Marquee, Pair, Phone, TabBar } from '../ui/chrome.tsx'
import type { Tone } from '../ui/chrome.tsx'
import type { TextKey } from '../language.ts'
import { getLinks } from '../links.ts'
import { useNav } from '../nav.tsx'
import { openLink } from '../telegram.ts'
import type { OrderId } from '../routes.ts'
import { translate } from '../language.ts'

type OrderRow = { id: OrderId; day?: TextKey; time: string; amount: string; status: TextKey; tone: Tone }

// Figma 10 / 我的订单 的示例订单。
const sampleActive: OrderRow[] = [{ id: 'accepted', time: '12:00 – 12:05', amount: '100.00', status: 'order.accepted', tone: 'brand' }]
const sampleHistory: OrderRow[] = [
  { id: 'missed', time: '12:00 – 12:05', amount: '100.00', status: 'order.missed', tone: 'muted' },
  { id: 'pending', time: '11:55 – 12:00', amount: '100.00', status: 'order.pending', tone: 'warn' },
  { id: 'claimable', time: '11:50 – 11:55', amount: '119.80', status: 'order.claimable', tone: 'brand' },
  { id: 'refunded', time: '11:45 – 11:50', amount: '100.00', status: 'order.refunded', tone: 'muted' },
  { id: 'receipt', day: 'order.yesterday', time: '12:00', amount: '119.80', status: 'order.paid', tone: 'up' },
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
              <small><Marquee>{row.day ? `${translate(row.day)} ${row.time}` : row.time}</Marquee></small>
            </span>
            <span className="order-side">
              <b>{row.amount} USDT</b>
              <small>
                <span className="tone-up">{translate('common.up')}</span>
                <span className={`tone-${row.tone}`}>{translate(row.status)}</span>
              </small>
            </span>
          </button>
        </div>
      ))}
    </section>
  )
}

export function OrdersScreen() {
  return (
    <Phone dock={<TabBar current="orders" />}>
      <header className="topbar title-bar">
        <h1>{translate('tab.orders')}</h1>
        <span className="title-side">
          <span>UTC</span>
          <InfoButton onClick={() => openLink(getLinks().rules)} />
        </span>
      </header>
      <div className="phone-body orders-body">
        <h2 className="section-label">{translate('order.active')}</h2>
        <OrderList label={translate('order.active')} rows={sampleActive} />
        <h2 className="section-label">{translate('order.others')}</h2>
        <OrderList label={translate('order.others')} rows={sampleHistory} />
      </div>
    </Phone>
  )
}
