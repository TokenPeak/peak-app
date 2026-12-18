import { useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { MarketRow, NavBar, Pair, Phone } from '../ui/chrome.tsx'
import { sampleQuotes } from '../sample.ts'
import { useNav } from '../nav.tsx'

const markets = [sampleQuotes.sol, sampleQuotes.btc, sampleQuotes.eth, sampleQuotes.ton, sampleQuotes.bnb, sampleQuotes.xrp]

export function PairsScreen() {
  const { back, push } = useNav()
  const [query, setQuery] = useState('')
  const openRound = () => push({ kind: 'round', phase: 'open' })
  const q = query.trim().toLowerCase()
  const shown = markets.filter((m) => !q || m.symbol.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))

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
        <button type="button" className="recent" onClick={openRound}>
          <Pair />
          <span className="recent-name">
            SOL<i>/</i>USDT
          </span>
        </button>
        <div className="section-head">
          <h2 className="section-label">全部市场</h2>
          <span className="section-note">本轮涨跌</span>
        </div>
        {shown.length > 0 ? (
          <section className="card list" aria-label="全部市场">
            {shown.map((quote, index) => (
              <div key={quote.base}>
                {index > 0 && <div className="list-divider" />}
                {/* 示例只有 SOL / USDT 的本轮走势，其他交易对不可进入。 */}
                <MarketRow quote={quote} pair onClick={quote.base === 'sol' ? openRound : undefined} />
              </div>
            ))}
          </section>
        ) : (
          <p className="note" role="status">
            没有匹配的交易对
          </p>
        )}
      </div>
    </Phone>
  )
}
