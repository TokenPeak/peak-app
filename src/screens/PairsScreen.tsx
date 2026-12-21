import { useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NavBar, Pair, Phone } from '../ui/chrome.tsx'
import { MarketList } from '../ui/market.tsx'
import { getListedBases, getToken } from '../ui/tokens.ts'
import type { MarketPair } from '../api/marketApi.ts'
import { useNav } from '../nav.tsx'
import { usePairs } from '../useMarket.ts'

const designBases = ['SOL', 'BTC', 'ETH', 'GRAM', 'BNB', 'XRP']

export function PairsScreen() {
  const { back, push } = useNav()
  const [query, setQuery] = useState('')
  const { result } = usePairs()
  const pairs = result?.status === 'ready' ? result.data : []
  const openRound = (pair?: MarketPair) => push({ kind: 'round', phase: 'open', pair })
  const q = query.trim().toLowerCase()
  const shown = getListedBases(designBases, pairs)
    .filter((base) => !q || base.toLowerCase().includes(q) || getToken(base)?.name?.toLowerCase().includes(q))

  return (
    <Phone>
      <NavBar title="选择交易对" onBack={back} />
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
        <h2 className="section-label">最近浏览</h2>
        <button type="button" className="recent" onClick={() => openRound()}>
          {/* 没有浏览记录来源，不用其他交易对代替。 */}
          <Pair base="" />
          <span className="recent-name">
            --<i>/</i>--
          </span>
        </button>
        <div className="section-head">
          <h2 className="section-label">全部市场</h2>
          <span className="section-note">本轮涨跌</span>
        </div>
        {shown.length > 0 ? (
          <MarketList
            label="全部市场"
            bases={shown}
            pairs={pairs}
            hasPair
            // 没有行情的交易对与原设计一样不可进入。
            getAction={(pair) => pair && (() => openRound(pair))}
          />
        ) : (
          <p className="note" role="status">
            没有匹配的交易对
          </p>
        )}
      </div>
    </Phone>
  )
}
