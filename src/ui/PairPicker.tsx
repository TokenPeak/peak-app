import { useState } from 'react'
import { readRecentPairs } from '../recentPairs.ts'
import type { RecentPair } from '../recentPairs.ts'
import { usePairs } from '../useMarket.ts'
import { assets } from './assets.ts'
import { Pair } from './chrome.tsx'
import { Icon } from './Icon.tsx'
import { MarketList } from './market.tsx'
import { getListedBases, getToken } from './tokens.ts'

const designBases = ['SOL', 'BTC', 'ETH', 'GRAM', 'BNB', 'XRP']

/** 搜索、最近浏览和全部市场。“选择交易对”页面和本轮走势的底部弹层共用；弹层里搜索框不动，只有 pairs-list 滚动。 */
export function PairPicker({ onPick }: { onPick: (pair: RecentPair) => void }) {
  const [query, setQuery] = useState('')
  const [recentPairs] = useState(readRecentPairs)
  const { result } = usePairs()
  const pairs = result?.status === 'ready' ? result.data : []
  const q = query.trim().toLowerCase()
  const shown = getListedBases(designBases, pairs)
    .filter((base) => !q || base.toLowerCase().includes(q) || getToken(base)?.name?.toLowerCase().includes(q))

  return (
    <div className="phone-body pairs-body">
      <label className="search">
        <Icon src={assets.iconSearchMuted} size={19} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索币种或名称"
          aria-label="搜索币种或名称"
        />
      </label>
      <div className="pairs-list">
        {recentPairs.length > 0 && (
          <>
            <h2 className="section-label">最近浏览</h2>
            <div className="recent-list">
              {recentPairs.map((pair) => (
                <button key={pair.code} type="button" className="recent" onClick={() => onPick(pair)}>
                  <Pair base={pair.base} />
                  <span className="recent-name">
                    {pair.base}<i>/</i>{pair.quote}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="section-head">
          <h2 className="section-label">全部市场</h2>
          <span className="section-note">本轮涨跌</span>
        </div>
        {shown.length > 0 ? (
          <MarketList
            label="全部市场"
            bases={shown}
            pairs={pairs}
            // 搜索时只列出匹配的行，不加占位行。
            isLoading={!result && !q}
            hasPair
            // 没有行情的交易对与原设计一样不可进入。
            getAction={(pair) => pair && (() => onPick(pair))}
          />
        ) : (
          <p className="note" role="status">
            没有匹配的交易对
          </p>
        )}
      </div>
    </div>
  )
}
