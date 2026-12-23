// me 是不在底部导航里的“我的”页，与 settings 内容相同。
export const tabNames = ['market', 'orders', 'explore', 'me'] as const
export type TabName = (typeof tabNames)[number]

// learn、guide 是探索页的两篇活动详情。
export const pageNames = ['settings', 'connect', 'rules', 'pairs', 'draft', 'learn', 'guide'] as const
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

export type Screen =
  | { kind: 'tab'; tab: TabName }
  | { kind: Page }
  | { kind: 'order'; id: OrderId }
  // pair 为选中的交易对，不写入 hash；缺省时使用行情列表的第一个。
  | { kind: 'round'; phase: RoundPhase; pair?: { code: string; base: string; quote: string } }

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
  const segments = hash.replace(/^#\/?/, '').split('/')
  const [id, sub] = segments
  if (segments.length === 1) {
    if (oneOf(tabNames, id)) return { kind: 'tab', tab: id }
    if (oneOf(pageNames, id)) return { kind: id }
  }
  if (segments.length === 2) {
    if (id === 'order' && oneOf(orderIds, sub)) return { kind: 'order', id: sub }
    if (id === 'round' && oneOf(roundPhases, sub)) return { kind: 'round', phase: sub }
  }
  return { kind: 'tab', tab: 'market' }
}

/** 会员账号相关页面：未登录访问时回到欢迎页，市场与钱包页允许游客浏览。 */
export function isMemberScreen(screen: Screen) {
  if (screen.kind === 'order') return true
  if (screen.kind === 'tab') return screen.tab === 'orders' || screen.tab === 'me'
  return screen.kind === 'settings' || screen.kind === 'draft'
}
