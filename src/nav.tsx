import { createContext, useContext } from 'react'

export type TabName = 'market' | 'orders' | 'me'

const pages = ['settings', 'connect', 'payout', 'rules', 'pairs', 'draft', 'verify', 'verified'] as const
type Page = (typeof pages)[number]

// 订单详情 / 收款凭证共用一个模板，id 对应 Figma 画板的订单状态。
export const orderIds = [
  'accepted',
  'accepted-down',
  'signed',
  'confirming',
  'settled',
  'lost',
  'receipt',
  'pending',
  'missed',
  'refunded',
  'claimable',
  'claimed',
  'review',
] as const
export type OrderId = (typeof orderIds)[number]

// 本轮走势的阶段：open 可下单；closed/settling 为已下单后的封盘、结算中。
export const roundPhases = ['open', 'closed', 'settling', 'closed-down', 'settling-down'] as const
export type RoundPhase = (typeof roundPhases)[number]

export type Screen =
  | { kind: 'tab'; tab: TabName }
  | { kind: Page }
  | { kind: 'order'; id: OrderId }
  | { kind: 'round'; phase: RoundPhase }

type NavValue = {
  screen: Screen
  push: (screen: Screen) => void
  back: () => void
  tab: (tab: TabName) => void
}

export const NavContext = createContext<NavValue | null>(null)

export function screenId(screen: Screen) {
  if (screen.kind === 'tab') return screen.tab
  if (screen.kind === 'order') return `order/${screen.id}`
  if (screen.kind === 'round') return `round/${screen.phase}`
  return screen.kind
}

function oneOf<T extends string>(list: readonly T[], value: string | undefined): value is T {
  return list.includes(value as T)
}

export function screenFromHash(hash = window.location.hash): Screen {
  const [id, sub] = hash.replace(/^#\/?/, '').split('/')
  if (id === 'orders' || id === 'me' || id === 'market') return { kind: 'tab', tab: id }
  if (oneOf(pages, id)) return { kind: id }
  if (id === 'order' && oneOf(orderIds, sub)) return { kind: 'order', id: sub }
  if (id === 'round' && oneOf(roundPhases, sub)) return { kind: 'round', phase: sub }
  return { kind: 'tab', tab: 'market' }
}

export function useNav() {
  const value = useContext(NavContext)
  if (!value) throw new Error('useNav must be used inside NavProvider')
  return value
}
