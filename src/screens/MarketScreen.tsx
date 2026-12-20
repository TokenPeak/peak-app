import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Phone, RoundButton, TabBar } from '../ui/chrome.tsx'
import { Change, MarketContent, MarketList } from '../ui/market.tsx'
import { formatChange, formatPrice } from '../market.ts'
import type { MarketPair } from '../marketApi.ts'
import { useNav } from '../nav.tsx'
import { usePairs } from '../useMarket.ts'

const summitMark = { up: '▲ ', down: '▼ ', flat: '', unknown: '' }

/** 首页行情卡：显示接口返回的第一个交易对；没有数据时只保留底图。 */
function Summit({ pair, onOpen }: { pair: MarketPair | undefined; onOpen: (code: string) => void }) {
  const mesh = <img className="summit-mesh" src={assets.summitMesh} alt="" width={358} height={92} />
  if (!pair) return <div className="summit">{mesh}</div>
  const [whole, fraction] = formatPrice(pair.price).split('.')
  return (
    <button type="button" className="summit" onClick={() => onOpen(pair.code)}>
      <span className="summit-price">
        {whole}{fraction !== undefined && <>.<span>{fraction}</span></>}
      </span>
      <span className="summit-change">
        <span>{pair.base} / {pair.quote}</span>
        <span><Change pair={pair} mark={summitMark} /></span>
        <span>{formatChange(pair.change)}</span>
      </span>
      <img className="summit-qr" src={assets.iconQr} alt="" width={16} height={16} />
      {mesh}
    </button>
  )
}

export function MarketScreen() {
  const { push } = useNav()
  const pairs = usePairs()
  const openPairs = () => push({ kind: 'pairs' })
  const openPair = (code: string) => push({ kind: 'pair', code })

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
        <Summit pair={pairs.result?.status === 'ready' ? pairs.result.data[0] : undefined} onOpen={openPair} />
        <div className="section-head">
          <h2 className="section-label">市场</h2>
          <button type="button" className="link" onClick={openPairs}>
            查看全部
            <Icon src={assets.iconCaretRight} size={14} />
          </button>
        </div>
        <MarketContent query={pairs} empty={(list) => list.length ? null : '暂无交易对'}>
          {(list) => <MarketList label="市场" pairs={list} onOpen={openPair} />}
        </MarketContent>
      </div>
    </Phone>
  )
}
