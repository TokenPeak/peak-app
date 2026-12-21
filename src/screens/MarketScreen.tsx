import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Phone, RoundButton, TabBar } from '../ui/chrome.tsx'
import { MarketList } from '../ui/market.tsx'
import { formatUsd } from '../market.ts'
import { useNav } from '../nav.tsx'
import { usePairs } from '../useMarket.ts'

const bases = ['BTC', 'ETH', 'TON', 'XRP', 'BNB']

export function MarketScreen() {
  const { push } = useNav()
  const openPairs = () => push({ kind: 'pairs' })
  const { result } = usePairs()
  const pairs = result?.status === 'ready' ? result.data : []
  // 卡片显示接口返回的第一个交易对，没有数据时保留卡片和跳转，数值显示 --。
  const pair = pairs.at(0)
  const [whole, fraction] = formatUsd(pair?.price).split('.')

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
          aria-label={pair ? `${pair.base} / ${pair.quote} 本轮走势，${formatUsd(pair.price)}，涨跌未知` : '本轮走势'}
          onClick={() => push({ kind: 'round', phase: 'open', pair })}
        >
          <span className="summit-price">
            {whole}
            {fraction !== undefined && <>.<span>{fraction}</span></>}
          </span>
          <span className="summit-change">
            {/* 这里是本轮涨跌，接口只有 24 小时涨跌，不能代替。 */}
            <span>--</span>
            <span>--</span>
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
        <MarketList label="市场" bases={bases} pairs={pairs} getAction={() => openPairs} />
      </div>
    </Phone>
  )
}
