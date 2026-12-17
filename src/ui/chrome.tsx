import type { ReactNode } from 'react'
import { assets } from './assets.ts'
import { Icon } from './Icon.tsx'
import { useNav } from '../nav.tsx'
import type { TabName } from '../nav.tsx'

export function Phone({
  children,
  dock,
}: {
  children: ReactNode
  dock?: ReactNode
}) {
  return (
    <div className="phone">
      {children}
      {dock}
    </div>
  )
}

export function Lockup() {
  return (
    <div className="lockup">
      <img src={assets.logoMark} alt="" width={28} height={17} />
      <img src={assets.logoWord} alt="Peak" width={74} height={22} />
    </div>
  )
}

export function RoundButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick?: () => void
  children: ReactNode
}) {
  return (
    <button type="button" className="icon-button" aria-label={label} onClick={onClick}>
      <span>{children}</span>
    </button>
  )
}

export function TabBar({ current }: { current: TabName }) {
  const { tab } = useNav()
  const items: { id: TabName; label: string; icon: string; active: string }[] = [
    { id: 'market', label: '市场', icon: assets.iconMarket, active: assets.iconMarketBrand },
    { id: 'orders', label: '订单', icon: assets.iconOrders, active: assets.iconOrdersBrand },
    { id: 'me', label: '探索', icon: assets.iconCompass, active: assets.iconCompassBrand },
  ]
  return (
    <div className="dock">
      <nav className="tabs" aria-label="主导航">
        {items.map((item) => {
          const selected = item.id === current
          return (
            <button
              key={item.id}
              type="button"
              className="tab"
              aria-current={selected ? 'page' : undefined}
              onClick={() => tab(item.id)}
            >
              <Icon src={selected ? item.active : item.icon} size={20} />
              {item.label}
            </button>
          )
        })}
      </nav>
    </div>
  )
}

export function PrimaryButton({
  children,
  onClick,
}: {
  children: ReactNode
  onClick: () => void
}) {
  return (
    <div className="dock action-dock">
      <button type="button" className="primary" onClick={onClick}>
        {children}
      </button>
    </div>
  )
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <RoundButton label="返回" onClick={onClick}>
      <Icon src={assets.iconArrowLeft} size={20} />
    </RoundButton>
  )
}

export function InfoButton({ onClick }: { onClick: () => void }) {
  return (
    <RoundButton label="说明" onClick={onClick}>
      <Icon src={assets.iconInfo} size={20} />
    </RoundButton>
  )
}
