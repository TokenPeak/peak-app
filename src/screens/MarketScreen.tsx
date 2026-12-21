import { useEffect, useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NetworkTag, Phone, RoundButton, TabBar, WalletChip } from '../ui/chrome.tsx'
import { MarketList } from '../ui/market.tsx'
import { getListedBases } from '../ui/tokens.ts'
import { useNav } from '../nav.tsx'
import { usePairs } from '../useMarket.ts'
import { networkLabel, useWalletNetwork } from '../network.ts'
import type { TonNetwork } from '../network.ts'
import { loadWalletBalances } from '../api/walletApi.ts'
import type { WalletBalances } from '../api/walletApi.ts'
import { formatDelta, formatPercent, formatUsd, getTrend, getWalletWorth } from '../market.ts'

const designBases = ['BTC', 'ETH', 'GRAM', 'XRP', 'BNB']
/** 首页最多列出的币种数，其余在“查看全部”里。 */
const maxRows = 10
const trendMark = { up: '▲ ', down: '▼ ', flat: '', unknown: '' }
const trendWord = { up: '上涨', down: '下跌', flat: '持平', unknown: '' }

/** 打开首页或换钱包时读一次余额；换钱包、断开或离开页面时取消。结果只属于发出请求的地址。 */
function useWalletBalances(wallet: { network: TonNetwork; address: string } | null) {
  const [loaded, setLoaded] = useState<{ address: string; balances: WalletBalances | null } | null>(null)
  const network = wallet?.network
  const address = wallet?.address

  useEffect(() => {
    if (!network || !address) return
    const controller = new AbortController()
    void loadWalletBalances(network, address, controller.signal).then((balances) => {
      if (!controller.signal.aborted) setLoaded({ address, balances })
    })
    return () => controller.abort()
  }, [network, address])

  return loaded && loaded.address === address ? loaded.balances : null
}

export function MarketScreen() {
  const { push } = useNav()
  const openPairs = () => push({ kind: 'pairs' })
  const openSettings = () => push({ kind: 'settings' })
  const { result } = usePairs()
  const pairs = result?.status === 'ready' ? result.data : []
  const walletNetwork = useWalletNetwork()
  const wallet = walletNetwork.status === 'connected' ? { network: walletNetwork.target, address: walletNetwork.address } : null
  const balances = useWalletBalances(wallet)
  // 原生币 GRAM 按 GRAM/USDT 折算；测试网也用同一个价，卡片右上角标“测试网”（项目负责人的决定）。
  const worth = balances && getWalletWorth(balances, pairs.find((pair) => pair.base === 'GRAM' && pair.quote === 'USDT'))
  const [whole, fraction] = formatUsd(worth?.total).split('.')
  const trend = getTrend(worth?.change ?? null)
  const changeLabel = worth?.change == null ? '涨跌未知'
    : `${trendWord[trend]} ${formatPercent(worth.percent)}，${formatDelta(worth.change)}`

  return (
    <Phone dock={<TabBar current="market" />}>
      <header className="topbar market-top">
        {/* 连接钱包后与设置页一样显示 TON 标志、地址和网络，仍进入设置。 */}
        {wallet ? (
          <WalletChip
            address={wallet.address}
            network={wallet.network}
            label={`设置，钱包地址 ${wallet.address}，TON ${networkLabel[wallet.network]}`}
            onClick={openSettings}
          />
        ) : (
          <RoundButton label="设置" large onClick={openSettings}>
            <Icon src={assets.iconWalletInk} size={22} />
          </RoundButton>
        )}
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
        {/* 我的资产（Figma 节点名“我的资产”）：已连接钱包的 TON 和 USD₮ 总值（USDT 计）与 24 小时涨跌。 */}
        <section
          className="summit"
          aria-label={worth ? `我的资产，总值 ${formatUsd(worth.total)}，24 小时${changeLabel}` : '我的资产，总值和涨跌未知'}
        >
          {wallet?.network === 'testnet' && (
            <span className="summit-network"><NetworkTag network="testnet" /></span>
          )}
          <span className="summit-price">
            {whole}
            {fraction !== undefined && <>.<span>{fraction}</span></>}
          </span>
          <span className="summit-change">
            <span>{trendMark[trend]}{formatPercent(worth?.percent)}</span>
            <span>{formatDelta(worth?.change)}</span>
          </span>
          <img className="summit-qr" src={assets.iconQr} alt="" width={16} height={16} />
          <img className="summit-mesh" src={assets.summitMesh} alt="" width={358} height={92} />
        </section>
        <div className="section-head">
          <h2 className="section-label">市场</h2>
          <button type="button" className="link" onClick={openPairs}>
            查看全部
            <Icon src={assets.iconCaretRight} size={14} />
          </button>
        </div>
        <MarketList
          label="市场"
          bases={getListedBases(designBases, pairs).slice(0, maxRows)}
          pairs={pairs}
          // 进入该币种的本轮走势；没有行情的币种与交易对列表一样不可进入。
          getAction={(pair) => pair && (() => push({ kind: 'round', phase: 'open', pair }))}
        />
      </div>
    </Phone>
  )
}
