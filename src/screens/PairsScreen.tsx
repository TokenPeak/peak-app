import { useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NavBar, Pair, Phone } from '../ui/chrome.tsx'
import { MarketContent, MarketList } from '../ui/market.tsx'
import { getToken } from '../ui/tokens.ts'
import type { MarketPair } from '../marketApi.ts'
import { useNav } from '../nav.tsx'
import { usePairs } from '../useMarket.ts'

export function PairsScreen() {
  const { back, push } = useNav()
  const [query, setQuery] = useState('')
  const pairs = usePairs()
  const text = query.trim().toLowerCase()
  const isMatch = (pair: MarketPair) =>
    [pair.code, `${pair.base}/${pair.quote}`, getToken(pair.base)?.name].some((name) => name?.toLowerCase().includes(text))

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
        {/* 示例：进入 SOL / USDT 本轮走势和下单演示，与行情接口无关。 */}
        <button type="button" className="recent" onClick={() => push({ kind: 'round', phase: 'open' })}>
          <Pair />
          <span className="recent-name">
            SOL<i>/</i>USDT
          </span>
        </button>
        <div className="section-head">
          <h2 className="section-label">全部市场</h2>
          <span className="section-note">24 小时涨跌</span>
        </div>
        <MarketContent query={pairs} empty={(list) => list.length ? null : '暂无交易对'}>
          {(list) => {
            const shown = list.filter(isMatch)
            return shown.length > 0
              ? <MarketList label="全部市场" pairs={shown} hasPair onOpen={(code) => push({ kind: 'pair', code })} />
              : <p className="note" role="status">没有匹配的交易对</p>
          }}
        </MarketContent>
      </div>
    </Phone>
  )
}
