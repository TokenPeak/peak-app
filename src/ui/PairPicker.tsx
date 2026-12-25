import { useState } from 'react'
import { readRecentPairs } from '../recentPairs.ts'
import type { RecentPair } from '../recentPairs.ts'
import { useRankedPairs } from '../useMarket.ts'
import { assets } from './assets.ts'
import { Pair } from './chrome.tsx'
import { Icon } from './Icon.tsx'
import { MarketList } from './market.tsx'
import { getListedBases, getToken } from './tokens.ts'
import { translate } from '../language.ts'

const designBases = ['SOL', 'BTC', 'ETH', 'GRAM', 'BNB', 'XRP']

/** 搜索、最近浏览和全部市场。“选择交易对”页面和本轮走势的底部弹层共用；弹层里搜索框不动，只有 pairs-list 滚动。 */
export function PairPicker({ onPick }: { onPick: (pair: RecentPair) => void }) {
  const [query, setQuery] = useState('')
  const [recentPairs] = useState(readRecentPairs)
  const { pairs, isWaiting } = useRankedPairs()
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
          placeholder={translate('quote.searchHint')}
          aria-label={translate('quote.searchHint')}
        />
      </label>
      <div className="pairs-list">
        {recentPairs.length > 0 && (
          <>
            <h2 className="section-label">{translate('quote.recent')}</h2>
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
          <h2 className="section-label">{translate('quote.all')}</h2>
          <span className="section-note">{translate('quote.roundChange')}</span>
        </div>
        {shown.length > 0 ? (
          <MarketList
            label={translate('quote.all')}
            bases={shown}
            pairs={pairs}
            // 搜索时只列出匹配的行，不加占位行。
            isLoading={isWaiting && !q}
            hasPair
            // 没有行情的交易对与原设计一样不可进入。
            getAction={(pair) => pair && (() => onPick(pair))}
          />
        ) : (
          <p className="note" role="status">
            {translate('quote.noMatch')}
          </p>
        )}
      </div>
    </div>
  )
}
