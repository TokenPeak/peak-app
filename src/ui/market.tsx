import type { ReactNode } from 'react'
import { formatPercent, formatPrice, getTrend } from '../market.ts'
import type { Trend } from '../market.ts'
import type { MarketPair } from '../marketApi.ts'
import type { MarketQuery } from '../useMarket.ts'
import { Loading, Pair, TokenMark } from './chrome.tsx'
import type { Tone } from './chrome.tsx'
import { getToken } from './tokens.ts'

const trendTone: Record<Trend, Tone> = { up: 'up', down: 'down', flat: 'muted', unknown: 'muted' }
const trendMark: Record<Trend, string> = { up: '↗ ', down: '↘ ', flat: '', unknown: '' }
const trendLabel: Record<Trend, string> = { up: '上涨', down: '下跌', flat: '持平', unknown: '涨跌' }

/** 24 小时涨跌：箭头、颜色和读屏文字共同表达方向。 */
export function Change({ pair, mark = trendMark }: { pair: MarketPair; mark?: Record<Trend, string> }) {
  const trend = getTrend(pair.change)
  return (
    <>
      <span aria-hidden="true">{mark[trend]}</span>
      <span className="sr-only">24 小时{trendLabel[trend]} </span>
      {formatPercent(pair.changePercent)}
    </>
  )
}

/** 报价行（Figma Peak / Market row）：hasPair 为交易对样式，否则为单币样式。 */
function MarketRow({ pair, hasPair, onClick }: { pair: MarketPair; hasPair?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="market-row" onClick={onClick}>
      {hasPair && pair.quote === 'USDT' ? <Pair base={pair.base} size={34} /> : <TokenMark symbol={pair.base} size={34} />}
      <span className="quote">
        <span>
          <b>{hasPair ? `${pair.base} / ${pair.quote}` : pair.base}</b>
          <small>{getToken(pair.base)?.name ?? `${pair.base} / ${pair.quote}`}</small>
        </span>
        <span className="end">
          <b>{formatPrice(pair.price)}</b>
          <small className={`tone-${trendTone[getTrend(pair.change)]}`}>
            <Change pair={pair} />
          </small>
        </span>
      </span>
    </button>
  )
}

export function MarketList({ label, pairs, hasPair, onOpen }: {
  label: string
  pairs: MarketPair[]
  hasPair?: boolean
  onOpen: (code: string) => void
}) {
  return (
    <section className="card list" aria-label={label}>
      {pairs.map((pair, index) => (
        <div key={pair.code}>
          {index > 0 && <div className="list-divider" />}
          <MarketRow pair={pair} hasPair={hasPair} onClick={() => onOpen(pair.code)} />
        </div>
      ))}
    </section>
  )
}

const failureText = {
  unconfigured: '行情服务未启用',
  notFound: '交易对不存在或未启用',
  error: '行情加载失败，请检查网络后重试',
}

/** 行情请求的加载、失败和空数据提示；有数据且不为空时只渲染 children。 */
export function MarketContent<T>({ query, empty, children }: {
  query: MarketQuery<T>
  /** 返回空数据提示，不为空时返回 null。 */
  empty: (data: T) => string | null
  children: (data: T) => ReactNode
}) {
  const { result, isLoading, reload } = query
  const message = !result || (isLoading && result.status !== 'ready') ? '行情加载中…'
    : result.status === 'ready' ? empty(result.data) : failureText[result.status]
  if (message === null && result?.status === 'ready') return children(result.data)
  return (
    <div className="market-status" aria-busy={isLoading}>
      <p className="note"><Loading>{message}</Loading></p>
      {result && result.status !== 'unconfigured' && (
        <button type="button" className="link" disabled={isLoading} onClick={reload}>重试</button>
      )}
    </div>
  )
}
