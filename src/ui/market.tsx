import { useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { TextKey } from '../language.ts'
import { formatPercent, formatUsd, getTrend, trendTone } from '../market.ts'
import type { Trend } from '../market.ts'
import type { MarketPair } from '../api/marketApi.ts'
import type { MarketQuery } from '../useMarket.ts'
import { Loading, Pair, Skeleton, TokenMark } from './chrome.tsx'
import { getToken } from './tokens.ts'
import { translate } from '../language.ts'

const trendMark: Record<Trend, string> = { up: '↗ ', down: '↘ ', flat: '', unknown: '' }
const trendLabel: Record<Trend, TextKey> = { up: 'quote.up', down: 'quote.down', flat: 'quote.flat', unknown: 'quote.change' }

/** 只取正负号和数字部分：货币符号本身可能带点（如 Fr.、Bs.F）。没有数字时为 NaN。 */
function toNumber(text: string) {
  const [digits] = /\d[\d,]*(\.\d+)?/.exec(text) ?? []
  return digits ? Number((text.startsWith('-') ? '-' : '') + digits.replaceAll(',', '')) : NaN
}

/** 价格文字按所在位置的宽度缩小（peak.css 的 .fit），一些货币的数字比美元长得多。逗号、小数点和空格算半个字符。 */
const toFit = (text: string) => ({ '--chars': text.length - text.replace(/[^,.\s]/g, '').length / 2 }) as CSSProperties

export function FitText({ children }: { children: string }) {
  return <span className="fit" style={toFit(children)}>{children}</span>
}

/**
 * 数值文字变化时只让变了的字符滚入并轻轻回弹：数值变大从下方、变小从上方，其余字符不动。按从右往左的位置比较，
 * 位数变化时小数点仍对齐。不是数值（如 --）时直接显示文字。读屏只读完整文字。系统要求减少动态效果时不滚动。
 */
export function Ticker({ text }: { text: string }) {
  const [shown, setShown] = useState({ text, previous: text })
  if (shown.text !== text) setShown({ text, previous: shown.text })
  if (!text || Number.isNaN(toNumber(text))) return text
  const { previous } = shown
  const isChanging = previous !== text && !Number.isNaN(toNumber(previous))
  const direction = toNumber(text) < toNumber(previous) ? 'ticker-down' : 'ticker-up'
  const offset = previous.length - text.length
  return (
    <span className="ticker fit" style={toFit(text)}>
      <span className="sr-only">{text}</span>
      <span className="ticker-digits" aria-hidden="true">
        {[...text].map((char, index) => {
          const isChanged = isChanging && previous[index + offset] !== char
          return (
            <span key={text.length - index} className="ticker-cell">
              <span key={isChanged ? previous : ''} className={isChanged ? direction : undefined}>{char}</span>
            </span>
          )
        })}
      </span>
    </span>
  )
}

/** 接口的 24 小时涨跌幅：箭头、颜色和读屏文字共同表达方向。报价行、本轮走势和未使用的 PairScreen 引用。 */
export function Change({ pair, mark = trendMark }: { pair: MarketPair; mark?: Record<Trend, string> }) {
  const trend = getTrend(pair.change)
  return (
    <>
      {/* 没有箭头文字时不留空元素，否则在 flex 的标签里多出一个间距。 */}
      {mark[trend] && <span aria-hidden="true">{mark[trend]}</span>}
      <span className="sr-only">{translate('quote.dayTrend', { trend: translate(trendLabel[trend]) })} </span>
      <Ticker text={formatPercent(pair.changePercent)} />
    </>
  )
}

/** 报价行（Figma Peak / Market row）：hasPair 为交易对样式，否则为单币样式。没有行情时价格为 --，首次加载时为骨骼条，没有 onClick 时为静态行。 */
function MarketRow({ base, pair, hasPair, isLoading, onClick }: {
  base: string
  pair?: MarketPair
  hasPair?: boolean
  isLoading?: boolean
  onClick?: () => void
}) {
  const body = (
    <>
      {hasPair ? <Pair base={base} size={34} /> : <TokenMark symbol={base} size={34} />}
      <span className="quote">
        <span>
          <b>{hasPair ? `${base} / USDT` : base}</b>
          <small>{getToken(base)?.name}</small>
        </span>
        <span className="end">
          <b>{isLoading ? <Skeleton>$0,000.00</Skeleton> : <Ticker text={formatUsd(pair?.price)} />}</b>
          {/* 原设计此处为本轮涨跌；按项目负责人 2026-12-22 的决定显示接口的涨跌幅。 */}
          <small className={`tone-${trendTone[getTrend(pair?.change ?? null)]}`}>
            {isLoading ? <Skeleton>00.00%</Skeleton> : pair ? <Change pair={pair} /> : '--'}
          </small>
        </span>
      </span>
    </>
  )
  return onClick ? (
    <button type="button" className="market-row" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="market-row">{body}</div>
  )
}

/** 首次加载时列表的总行数：已知的币种之外用骨骼行补足，行情到达时列表不会突然变长。 */
const loadingRows = 10

/** 始终显示原设计的 USDT 交易对；行情按币种填入，失败或接口未提供时行和布局不变，首次加载时数值为骨骼条。 */
export function MarketList({ label, bases, pairs, hasPair, isLoading = false, getAction }: {
  label: string
  bases: string[]
  pairs: MarketPair[]
  hasPair?: boolean
  isLoading?: boolean
  /** 返回该行的点击操作，没有则为静态行。 */
  getAction: (pair?: MarketPair) => (() => void) | undefined
}) {
  return (
    <section className="card list" aria-label={label} aria-busy={isLoading}>
      <span className="sr-only"><Loading>{isLoading ? translate('quote.loading') : ''}</Loading></span>
      {bases.map((base, index) => {
        const pair = pairs.find((item) => item.base === base && item.quote === 'USDT')
        return (
          <div key={base}>
            {index > 0 && <div className={hasPair ? 'list-divider' : 'list-divider token'} />}
            <MarketRow base={base} pair={pair} hasPair={hasPair} isLoading={isLoading} onClick={getAction(pair)} />
          </div>
        )
      })}
      {isLoading && Array.from({ length: loadingRows - bases.length }, (_, index) => (
        <div key={index} aria-hidden="true">
          <div className={hasPair ? 'list-divider' : 'list-divider token'} />
          <div className="market-row">
            <span className={hasPair ? 'skeleton token-skeleton pair' : 'skeleton token-skeleton'} />
            <span className="quote">
              <span><b><Skeleton>TOKEN</Skeleton></b><small><Skeleton>Token name</Skeleton></small></span>
              <span className="end"><b><Skeleton>$0,000.00</Skeleton></b><small><Skeleton>00.00%</Skeleton></small></span>
            </span>
          </div>
        </div>
      ))}
    </section>
  )
}

const failureText: Record<'unconfigured' | 'notFound' | 'error', TextKey> = {
  unconfigured: 'quote.off',
  notFound: 'quote.notFound',
  error: 'quote.failed',
}

/** 仅未使用的 PairScreen 引用。行情请求的加载、失败和空数据提示；有数据且不为空时只渲染 children。 */
export function MarketContent<T>({ query, empty, children }: {
  query: MarketQuery<T>
  /** 返回空数据提示，不为空时返回 null。 */
  empty: (data: T) => string | null
  children: (data: T) => ReactNode
}) {
  const { result, isLoading, reload } = query
  const message = !result || (isLoading && result.status !== 'ready') ? translate('quote.syncing')
    : result.status === 'ready' ? empty(result.data) : translate(failureText[result.status])
  if (message === null && result?.status === 'ready') return children(result.data)
  return (
    <div className="market-status" aria-busy={isLoading}>
      <p className="note"><Loading>{message}</Loading></p>
      {result && result.status !== 'unconfigured' && (
        <button type="button" className="link" disabled={isLoading} onClick={reload}>{translate('common.retry')}</button>
      )}
    </div>
  )
}
