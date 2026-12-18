import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { MarketRow, Phone, RoundButton, TabBar } from '../ui/chrome.tsx'
import { sampleQuotes } from '../sample.ts'
import { useNav } from '../nav.tsx'

const markets = [sampleQuotes.btc, sampleQuotes.eth, sampleQuotes.ton, sampleQuotes.xrp, sampleQuotes.bnb]

export function MarketScreen() {
  const { push } = useNav()
  const openPairs = () => push({ kind: 'pairs' })

  return (
    <Phone dock={<TabBar current="market" />}>
      <header className="topbar market-top">
        <RoundButton label="设置" large onClick={() => push({ kind: 'settings' })}>
          <Icon src={assets.iconWalletInk} size={22} />
        </RoundButton>
        <h1 className="sr-only">市场</h1>
        <div className="top-actions">
          {/* Figma 原型中礼物与搜索都进入“选择交易对”。 */}
          <RoundButton label="活动" large onClick={openPairs}>
            <Icon src={assets.iconGift} size={22} />
          </RoundButton>
          <RoundButton label="搜索交易对" large onClick={openPairs}>
            <Icon src={assets.iconSearch} size={22} />
          </RoundButton>
        </div>
      </header>
      <div className="phone-body market-body">
        <button
          type="button"
          className="summit"
          aria-label="SOL / USDT 本轮走势，$106.00，上涨 6.00%"
          onClick={() => push({ kind: 'round', phase: 'open' })}
        >
          <span className="summit-price">
            $106.<span>00</span>
          </span>
          <span className="summit-change">
            <span>▲ 6.00%</span>
            <span>+$30.00</span>
          </span>
          <img className="summit-qr" src={assets.iconQr} alt="" width={16} height={16} />
          <img className="summit-mesh" src={assets.summitMesh} alt="" width={358} height={92} />
        </button>
        <div className="section-head">
          <h2 className="section-label">市场</h2>
          <button type="button" className="link" onClick={openPairs}>
            查看全部
            <Icon src={assets.iconCaretRight} size={14} />
          </button>
        </div>
        <section className="card list" aria-label="市场">
          {markets.map((quote, index) => (
            <div key={quote.base}>
              {index > 0 && <div className="list-divider" />}
              <MarketRow quote={quote} onClick={openPairs} />
            </div>
          ))}
        </section>
      </div>
    </Phone>
  )
}
