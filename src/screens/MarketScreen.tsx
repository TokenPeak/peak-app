import { useEffect, useState } from 'react'
import { useTonConnectUI } from '@tonconnect/ui-react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NetworkTag, Phone, RoundButton, Skeleton, TabBar, WalletChip } from '../ui/chrome.tsx'
import { MarketList, Ticker } from '../ui/market.tsx'
import { getListedBases } from '../ui/tokens.ts'
import { useNav } from '../nav.tsx'
import { useRankedPairs } from '../useMarket.ts'
import { networkLabel, useWalletNetwork } from '../network.ts'
import type { TonNetwork } from '../network.ts'
import { apiConfig } from '../api/apiConfig.ts'
import { ping } from '../api/memberApi.ts'
import type { Connection } from '../api/memberApi.ts'
import { loadWalletBalances } from '../api/walletApi.ts'
import type { WalletBalances } from '../api/walletApi.ts'
import { alertNative } from '../telegram.ts'
import { formatDelta, formatPercent, formatUsd, getWalletWorth } from '../market.ts'
import { connectWallet } from '../walletPrompt.ts'
import { useIsWalletRestoring } from '../walletStorage.ts'

const designBases = ['BTC', 'ETH', 'GRAM', 'XRP', 'BNB']
/** 首页最多列出的币种数，其余在“查看全部”里。 */
const maxRows = 10
// 持平时也保留设计稿的三角形（项目负责人 2026-12-25 的决定）；没有涨跌数据时不显示，避免表示并不存在的方向。
const trendMark = { up: '▲', down: '▼', flat: '▲', unknown: '' }
const trendWord = { up: '上涨', down: '下跌', flat: '持平', unknown: '' }

/** 打开首页或换钱包时读一次余额；换钱包、断开或离开页面时取消。结果只属于发出请求的地址，读完之前为 undefined，读取失败为 null。 */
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

  return loaded && loaded.address === address ? loaded.balances : undefined
}

const pingMs = 10_000

/** 停留在首页时每 10 秒检测一次连接质量；页面转到后台时停止，回到前台立即重新检测。 */
function useConnection() {
  const [connection, setConnection] = useState<Connection>('unknown')

  useEffect(() => {
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      controller?.abort()
      clearTimeout(timer)
    }
    const check = async () => {
      stop()
      if (!apiConfig || document.hidden) return
      const { signal } = controller = new AbortController()
      const result = await ping(apiConfig, signal)
      if (signal.aborted) return
      setConnection(result)
      timer = setTimeout(check, pingMs)
    }
    void check()
    document.addEventListener('visibilitychange', check)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  return connection
}

const connectionLabel: Record<Connection, string> = { unknown: '未知', stable: '稳定', unstable: '不稳定', poor: '极差' }
// 设计只有三种状态；还没有检测结果时用稳定的图标去色显示（.signal-unknown）。
const connectionIcon: Record<Connection, string> = {
  unknown: assets.iconSignalStable, stable: assets.iconSignalStable, unstable: assets.iconSignalUnstable, poor: assets.iconSignalPoor,
}

/** 网络状态（Figma Control / Connection status 137:4017），点击说明它的作用。 */
function ConnectionButton() {
  const connection = useConnection()
  const title = `网络状态：${connectionLabel[connection]}`
  const explain = () => alertNative({
    title,
    message: '显示你的网络与 Peak 服务的连接情况，每 10 秒检测一次。\n\n绿色：稳定\n黄色：不稳定，行情和操作可能变慢\n红色：极差，请检查网络后再操作',
    action: '我已知晓',
  })
  return (
    <RoundButton label={title} large onClick={explain}>
      <Icon className={connection === 'unknown' ? 'signal-unknown' : undefined} src={connectionIcon[connection]} size={22} />
    </RoundButton>
  )
}

export function MarketScreen() {
  const { push } = useNav()
  const openPairs = () => push({ kind: 'pairs' })
  const openSettings = () => push({ kind: 'settings' })
  const { result, pairs, isWaiting } = useRankedPairs()
  const walletNetwork = useWalletNetwork()
  const wallet = walletNetwork.status === 'connected' ? { network: walletNetwork.target, address: walletNetwork.address } : null
  const balances = useWalletBalances(wallet)
  const [ui] = useTonConnectUI()
  // 原生币 GRAM 按 GRAM/USDT 折算；测试网也用同一个价，卡片右上角标“测试网”（项目负责人的决定）。
  const worth = balances && getWalletWorth(balances, pairs.find((pair) => pair.base === 'GRAM' && pair.quote === 'USDT'))
  // 折算要等余额和行情都有结果；任何一个失败时显示 --。
  const isWalletRestoring = useIsWalletRestoring() && !wallet
  const isWorthLoading = isWalletRestoring || (!!wallet && (balances === undefined || (!!balances && !result)))
  const [whole, fraction] = formatUsd(worth?.total).split('.')
  const trend = worth?.trend ?? 'unknown'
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
          <ConnectionButton />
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
        {/* 我的资产（Figma 节点名“我的资产”）：已连接钱包的 TON 和 USD₮ 总值（USDT 计）与 24 小时涨跌；没有钱包时换成连接按钮。 */}
        <section
          className="summit"
          aria-busy={isWorthLoading}
          aria-label={worth ? `我的资产，总值 ${formatUsd(worth.total)}，24 小时${changeLabel}`
            : isWorthLoading ? '我的资产，加载中' : wallet ? '我的资产，总值和涨跌未知' : '我的资产，未连接钱包'}
        >
          {wallet?.network === 'testnet' && (
            <span className="summit-network"><NetworkTag network="testnet" /></span>
          )}
          {!wallet && !isWalletRestoring ? (
            <button type="button" className="summit-connect" onClick={() => void connectWallet(ui)}>
              <Icon src={assets.tokenTon} size={20} />
              连接我的钱包
            </button>
          ) : isWorthLoading ? (
            <>
              <span className="summit-price"><Skeleton>$0,000.00</Skeleton></span>
              <span className="summit-change"><Skeleton>00.00% +$00.00</Skeleton></span>
            </>
          ) : (
            <>
              <span className="summit-price">
                <Ticker text={whole} />
                {fraction !== undefined && <>.<small><Ticker text={fraction} /></small></>}
              </span>
              <span className="summit-change">
                <span>{trendMark[trend] && <span className="summit-trend" aria-hidden="true">{trendMark[trend]}</span>}<Ticker text={formatPercent(worth?.percent)} /></span>
                <span><Ticker text={formatDelta(worth?.change)} /></span>
              </span>
            </>
          )}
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
          isLoading={isWaiting}
          // 进入该币种的本轮走势；没有行情的币种与交易对列表一样不可进入。
          getAction={(pair) => pair && (() => push({ kind: 'round', phase: 'open', pair }))}
        />
      </div>
    </Phone>
  )
}
