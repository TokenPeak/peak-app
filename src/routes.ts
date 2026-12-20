export const tabNames = ['market', 'orders', 'me'] as const
export type TabName = (typeof tabNames)[number]

export const pageNames = ['settings', 'connect', 'payout', 'rules', 'pairs', 'draft', 'verify', 'verified'] as const
type Page = (typeof pageNames)[number]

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

/** 交易对代码来自接口或 hash，只接受可安全放进路径的短代码，例如 BTC-USDT。 */
export function isPairCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(value)
}

export type Screen =
  | { kind: 'tab'; tab: TabName }
  | { kind: Page }
  | { kind: 'order'; id: OrderId }
  | { kind: 'round'; phase: RoundPhase }
  | { kind: 'pair'; code: string }

export function screenId(screen: Screen) {
  if (screen.kind === 'tab') return screen.tab
  if (screen.kind === 'order') return `order/${screen.id}`
  if (screen.kind === 'round') return `round/${screen.phase}`
  if (screen.kind === 'pair') return `pair/${screen.code}`
  return screen.kind
}

/** 监控使用的路由名。交易对代码可由 hash 任意填写，不上报。 */
export function routeName(screen: Screen) {
  return screen.kind === 'pair' ? 'pair' : screenId(screen)
}

function oneOf<T extends string>(list: readonly T[], value: string | undefined): value is T {
  return list.includes(value as T)
}

export function screenFromHash(hash = window.location.hash): Screen {
  const segments = hash.replace(/^#\/?/, '').split('/')
  const [id, sub] = segments
  if (segments.length === 1) {
    if (oneOf(tabNames, id)) return { kind: 'tab', tab: id }
    if (oneOf(pageNames, id)) return { kind: id }
  }
  if (segments.length === 2) {
    if (id === 'order' && oneOf(orderIds, sub)) return { kind: 'order', id: sub }
    if (id === 'round' && oneOf(roundPhases, sub)) return { kind: 'round', phase: sub }
    if (id === 'pair' && isPairCode(sub)) return { kind: 'pair', code: sub }
  }
  return { kind: 'tab', tab: 'market' }
}
