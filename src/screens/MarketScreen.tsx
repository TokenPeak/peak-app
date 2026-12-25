import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useTonConnectUI } from '@tonconnect/ui-react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NetworkTag, Phone, RoundButton, Skeleton, TabBar, WalletChip } from '../ui/chrome.tsx'
import { MarketList, Ticker } from '../ui/market.tsx'
import { getListedBases } from '../ui/tokens.ts'
import type { TextKey } from '../language.ts'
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
import { formatDelta, formatExactUsd, formatPercent, formatUsd, getWalletWorth } from '../market.ts'
import { connectWallet } from '../walletPrompt.ts'
import { useIsWalletRestoring } from '../walletStorage.ts'
import { assetViews, readAssetView, saveAssetView } from '../assetView.ts'
import { useSpoiler } from '../spoiler.ts'
import { useAssetDock } from '../assetDock.ts'
import { translate } from '../language.ts'

const designBases = ['BTC', 'ETH', 'GRAM', 'XRP', 'BNB']
/** 首页最多列出的币种数，其余在“查看全部”里。 */
const maxRows = 10
// 持平时也保留设计稿的三角形（项目负责人 2026-12-25 的决定）；没有涨跌数据时不显示，避免表示并不存在的方向。
const trendMark = { up: '▲', down: '▼', flat: '▲', unknown: '' }
const trendWord = { up: 'quote.up', down: 'quote.down', flat: 'quote.flat', unknown: 'quote.change' } as const

const firstRetryMs = 5000
const maxRetryMs = 60_000

/**
 * 打开首页或换钱包时读一次余额，失败后从 5 秒起逐次加倍重试，最长间隔 1 分钟，直到成功；换钱包、断开或离开页面时取消。
 * 结果只属于发出请求的地址，读完之前为 undefined，读取失败为 null。
 */
function useWalletBalances(wallet: { network: TonNetwork; address: string } | null) {
  const [loaded, setLoaded] = useState<{ address: string; balances: WalletBalances | null } | null>(null)
  const network = wallet?.network
  const address = wallet?.address

  useEffect(() => {
    if (!network || !address) return
    const controller = new AbortController()
    let timer = 0
    const load = async (retryMs: number) => {
      const balances = await loadWalletBalances(network, address, controller.signal)
      if (controller.signal.aborted) return
      setLoaded({ address, balances })
      if (!balances) timer = window.setTimeout(load, retryMs, Math.min(retryMs * 2, maxRetryMs))
    }
    void load(firstRetryMs)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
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

const connectionLabel: Record<Connection, TextKey> = { unknown: 'common.unknown', stable: 'market.connectionStable', unstable: 'market.connectionUnstable', poor: 'market.connectionPoor' }
// 设计只有三种状态；还没有检测结果时用稳定的图标去色显示（.signal-unknown）。
const connectionIcon: Record<Connection, string> = {
  unknown: assets.iconSignalStable, stable: assets.iconSignalStable, unstable: assets.iconSignalUnstable, poor: assets.iconSignalPoor,
}

/** 网络状态（Figma Control / Connection status 137:4017），点击说明它的作用。 */
function ConnectionButton() {
  const connection = useConnection()
  const title = translate('market.connection', { status: translate(connectionLabel[connection]) })
  const explain = () => alertNative({
    title,
    message: translate('market.connectionHelp'),
    action: translate('common.gotIt'),
  })
  return (
    <RoundButton label={title} large onClick={explain}>
      <Icon className={connection === 'unknown' ? 'signal-unknown' : undefined} src={connectionIcon[connection]} size={22} />
    </RoundButton>
  )
}

/** 可以用粒子遮住的内容（Telegram 剧透效果）。tone 是粒子的颜色，缺省与文字相同。 */
function Spoiler({ isHidden, tone, children }: { isHidden: boolean; tone?: 'up' | 'down'; children: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLSpanElement>(null)
  useSpoiler(canvas, text, isHidden)
  return (
    <span className={tone ? `spoiler spoiler-${tone}` : 'spoiler'} data-hidden={isHidden || undefined}>
      <span className="spoiler-text" ref={text}>{children}</span>
      <canvas ref={canvas} aria-hidden="true" />
    </span>
  )
}

/**
 * 资产卡的总值和涨跌（项目负责人 2026-12-25 的决定）：默认由粒子遮住，每次点击依次由粒子聚成数值、显示总值的完整精度、散回粒子。
 * 记住这个钱包上次的状态，换钱包或退出登录后重新遮住（assetView.ts）。worth 为 null 时没有可以遮住的内容，只显示 --。
 */
function AssetValues({ address, worth }: { address: string; worth: ReturnType<typeof getWalletWorth> }) {
  const [{ view, isExact }, setState] = useState(() => {
    const view = readAssetView(address)
    return { view, isExact: view === 'exact' }
  })
  const isHidden = !!worth && view === 'hidden'
  // 只在数字里的小数点处分开，货币符号本身可能带点。
  const total = worth && isExact ? formatExactUsd(worth.exact) : formatUsd(worth?.total)
  const pointIndex = total.search(/\.\d+$/)
  const [whole, fraction] = pointIndex < 0 ? [total] : [total.slice(0, pointIndex), total.slice(pointIndex + 1)]
  const trend = worth?.trend ?? 'unknown'
  const values = (
    <>
      <span className="summit-price" style={{ '--decimals': fraction?.length ?? 0 } as CSSProperties}>
        <Spoiler isHidden={isHidden}>
          <Ticker text={whole} />
          {fraction !== undefined && <>.<small><Ticker text={fraction} /></small></>}
        </Spoiler>
      </span>
      <span className="summit-change">
        <Spoiler isHidden={isHidden} tone={trend === 'up' || trend === 'down' ? trend : undefined}>
          <span>{trendMark[trend] && <span className="summit-trend" aria-hidden="true">{trendMark[trend]}</span>}<Ticker text={formatPercent(worth?.percent)} /></span>
          <span><Ticker text={formatDelta(worth?.change)} /></span>
        </Spoiler>
      </span>
    </>
  )
  if (!worth) return values

  const change = worth.change === null ? translate('market.assetsChangeUnknown')
    : translate('market.assetsChange', { trend: translate(trendWord[trend]), percent: formatPercent(worth.percent), delta: formatDelta(worth.change) })
  const showNext = () => {
    const next = assetViews[(assetViews.indexOf(view) + 1) % assetViews.length]
    // 从完整精度散回粒子时文字不变，下次显示时才换回两位小数。
    setState({ view: next, isExact: next !== 'shown' })
    saveAssetView(address, next)
  }
  return (
    <button
      type="button"
      className="summit-values"
      aria-label={isHidden ? translate('market.assetsHidden') : translate(view === 'exact' ? 'market.assetsExact' : 'market.assetsShown', { total, change })}
      onClick={showNext}
    >
      {values}
    </button>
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

  const head = useRef<HTMLElement>(null)
  const card = useRef<HTMLElement>(null)
  useAssetDock(head, card)

  return (
    <Phone dock={<TabBar current="market" />}>
      <header className="topbar market-top" ref={head}>
        {/* 连接钱包后与设置页一样显示 TON 标志、地址和网络，仍进入设置。 */}
        {wallet ? (
          <WalletChip
            address={wallet.address}
            network={wallet.network}
            label={translate('market.settingsWithWallet', { address: wallet.address, network: translate(networkLabel[wallet.network]) })}
            onClick={openSettings}
          />
        ) : (
          <RoundButton label={translate('market.settings')} large onClick={openSettings}>
            <Icon src={assets.iconWalletInk} size={22} />
          </RoundButton>
        )}
        <h1 className="sr-only">{translate('tab.markets')}</h1>
        <div className="top-actions">
          <ConnectionButton />
          {/* Figma 原型中礼物与搜索都进入“选择交易对”。 */}
          <RoundButton label={translate('explore.events')} large onClick={openPairs}>
            <Icon src={assets.iconGift} size={22} />
          </RoundButton>
          <RoundButton label={translate('market.search')} large onClick={openPairs}>
            <Icon src={assets.iconSearch} size={22} />
          </RoundButton>
        </div>
      </header>
      {/* 我的资产（Figma 节点名“我的资产”）：已连接钱包的 TON 和 USD₮ 总值（USDT 计）与 24 小时涨跌；没有钱包时换成连接按钮。
          上滑时卡片收进导航栏，只留数值（assetDock.ts）。 */}
      <section
        className="summit"
        ref={card}
        aria-busy={isWorthLoading}
        aria-label={worth ? translate('market.assets')
          : isWorthLoading ? translate('market.assetsLoading') : wallet ? translate('market.assetsUnknown') : translate('market.assetsNoWallet')}
      >
        <div className="summit-card">
          {!wallet && !isWalletRestoring && (
            <button type="button" className="summit-connect" onClick={() => void connectWallet(ui)}>
              <Icon src={assets.tokenTon} size={20} />
              {translate('market.connectMyWallet')}
            </button>
          )}
          <img className="summit-qr" src={assets.iconQr} alt="" width={16} height={16} />
          <img className="summit-mesh" src={assets.summitMesh} alt="" width={358} height={92} />
        </div>
        {wallet?.network === 'testnet' && (
          <span className="summit-network"><NetworkTag network="testnet" /></span>
        )}
        {isWorthLoading ? (
          <>
            <span className="summit-price"><Skeleton>$0,000.00</Skeleton></span>
            <span className="summit-change"><Skeleton>00.00% +$00.00</Skeleton></span>
          </>
        ) : wallet && (
          <AssetValues key={wallet.address} address={wallet.address} worth={worth ?? null} />
        )}
      </section>
      <div className="phone-body market-body">
        <div className="section-head">
          <h2 className="section-label">{translate('tab.markets')}</h2>
          <button type="button" className="link" onClick={openPairs}>
            {translate('market.viewAll')}
            <Icon src={assets.iconCaretRight} size={14} />
          </button>
        </div>
        <MarketList
          label={translate('tab.markets')}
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
