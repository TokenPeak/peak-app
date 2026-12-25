import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Loading, Pair, Phone, RoundButton, Sheet, SidePill, Skeleton } from '../ui/chrome.tsx'
import { RoundChart } from '../ui/RoundChart.tsx'
import type { ChartPoint } from '../ui/RoundChart.tsx'
import type { Side } from '../ui/chrome.tsx'
import { formatCents, isAmountDraft, toCents } from '../amount.ts'
import { candlePeriods, chartRanges, formatDelta, formatPercent, formatUsd, getChangeAt, getTrend, trendTone } from '../market.ts'
import type { ChartRange } from '../market.ts'
import { Change, FitText, Ticker } from '../ui/market.tsx'
import { PairPicker } from '../ui/PairPicker.tsx'
import type { TextKey } from '../language.ts'
import { getLinks } from '../links.ts'
import { useNav } from '../nav.tsx'
import { useQuoteFlight } from '../quoteFlight.ts'
import { readRecentPairs, saveRecentPair } from '../recentPairs.ts'
import type { RoundPhase, Screen } from '../routes.ts'
import { openLink, useTelegramBack } from '../telegram.ts'
import { currentTheme } from '../theme.ts'
import { useRoundMarket, useSampleTarget } from '../useMarket.ts'
import type { RoundMarket } from '../useMarket.ts'
import { useWalletPrompt } from '../walletPrompt.ts'
import { translate, translateNodes } from '../language.ts'

// 本轮走势的涨跌用箭头图标，不用文字箭头。
const noMark = { up: '', down: '', flat: '', unknown: '' }

const roundSeconds = 300

/**
 * 距本轮封盘的 mm:ss，每秒更新。ponytail: 接口没有轮期，按项目负责人 2026-12-22 的决定用本机时钟、
 * 每到整 5 分钟封盘；接口提供轮期后改用它。
 */
function useCloseCountdown(isEnabled: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isEnabled) return
    let timer = 0
    const tick = () => {
      setNow(Date.now())
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    }
    timer = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    return () => window.clearTimeout(timer)
  }, [isEnabled])
  const seconds = Math.floor(now / 1000)
  const left = roundSeconds - (seconds % roundSeconds)
  return {
    closesIn: `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`,
    /** 本轮开始的 Unix 秒。 */
    roundStart: seconds - (seconds % roundSeconds),
  }
}

type Pools = { pool: string; up: [string, number]; down: [string, number] }
type Round = Pools & { price: string; change: string; delta: string }

// Figma 02、07/08、33/34 的示例行情（SOL / USDT 5 分钟一轮）。
// 可下单阶段的价格和走势来自行情接口，目标价按上一轮的最后价格模拟（useSampleTarget）；
// 本轮涨跌、资金池、订单、费用、余额和收款地址没有数据来源，在原位置显示未知或 --。
// 封盘与结算阶段是 SOL 示例订单的演示，目标价与订单详情一致。
const sampleTarget = '100.00'
const sampleClosed: Round = {
  price: '103.00',
  change: '+3.00%',
  delta: '3.00',
  pool: '600.00 USDT',
  up: ['500.00', 83],
  down: ['100.00', 17],
}
const sampleClosedDown: Round = { ...sampleClosed, up: ['400.00', 67], down: ['200.00', 33] }

const sideLabel: Record<Side, TextKey> = { up: 'common.up', down: 'common.down' }

const yPrices = ['107.00', '105.00', '103.00', '101.00', '99.00']
const xLabels = ['12:00', '12:01', '12:02', '12:03', '12:04', '12:05']

/** 封盘与结算阶段的示例走势图；可下单阶段见 RoundChart。 */
function Chart({ phase }: { phase: RoundPhase }) {
  const ended = phase.startsWith('settling')
  const yLabels = yPrices.map(formatUsd)
  // 刻度宽度按字数估计：设计稿的 $107.00 共 7 个字符，约 46px。
  const labelWidth = { '--label-width': `${Math.max(...yLabels.map((label) => label.length)) * 46 / 7}px` } as CSSProperties
  return (
    <div className="chart" role="img" aria-label={translate('chart.label')} style={labelWidth}>
      {yLabels.map((label) => (
        <span key={label} className="chart-y">
          <i />
          {label}
        </span>
      ))}
      <img className="chart-full" src={ended ? assets.chartEnded : assets.chartLocked} alt="" width={350} height={210} />
      <span className={ended ? 'chart-dot ended' : 'chart-dot locked'} />
      <span className="chart-tag">{translate('common.target')}</span>
      <span className="chart-x">
        {xLabels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </span>
    </div>
  )
}

/**
 * 时间控件和图表类型按钮：趋势图选展示的时间范围，蜡烛图选每根的周期，放不下时左右滑动，选中项滚到中间。
 * 按钮显示切换后的类型。示例图表不随范围变化，没有 onSelect 时仅作展示。
 */
function Ranges({ ranges = chartRanges, selected, onSelect, onSwitch }: {
  ranges?: readonly ChartRange[]
  /** 行情还没读到时没有选中项。 */
  selected: ChartRange | null
  onSelect?: (range: ChartRange) => void
  onSwitch?: (ranges: readonly ChartRange[]) => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const isCandle = ranges === candlePeriods
  // 双色图标不能用遮罩着色，深色主题用设计给的另一份素材。
  const isDark = currentTheme() === 'dark'
  const icon = isCandle
    ? <Icon src={isDark ? assets.iconChartLineDark : assets.iconChartLine} size={14.3} />
    : <Icon src={isDark ? assets.iconCandlestickDark : assets.iconCandlestick} size={23} />

  useEffect(() => {
    const track = trackRef.current
    const item = track?.querySelector<HTMLElement>('.on')
    if (track && item) track.scrollTo({ left: item.offsetLeft - (track.clientWidth - item.offsetWidth) / 2 })
  }, [selected])

  return (
    <div className={isCandle ? 'ranges scroll' : 'ranges'}>
      <div ref={trackRef} className={isCandle ? 'ranges-track scroll' : 'ranges-track'} role="group"
        aria-label={isCandle ? translate('chart.periods') : translate('chart.ranges')} aria-hidden={!onSelect}>
        {ranges.map((range) => {
          const isSelected = range === selected
          const className = isSelected ? 'on' : undefined
          return onSelect ? (
            <button key={range.label} type="button" className={className} aria-pressed={isSelected} onClick={() => onSelect(range)}>
              {translate(range.label)}
            </button>
          ) : <span key={range.label} className={className}>{translate(range.label)}</span>
        })}
      </div>
      {onSwitch ? (
        <button type="button" className="ranges-k" aria-label={isCandle ? translate('chart.showLine') : translate('chart.showCandles')}
          onClick={() => onSwitch(isCandle ? chartRanges : candlePeriods)}>{icon}</button>
      ) : <span className="ranges-k" aria-hidden="true">{icon}</span>}
    </div>
  )
}

/** 可下单阶段的走势图和时间范围。所选范围读取失败时清空图表并说明，不用其他范围的走势代替。 */
function LiveMarket({ market, targetPrice, onPoint }: {
  market: RoundMarket
  targetPrice: string | null
  onPoint: (point: ChartPoint | undefined) => void
}) {
  const { selected, candles, now, shown, range, status, isLoading, ranges, setRange, setRanges } = market
  const note = range && candles.length > 0 && status === 'failed' ? translate('chart.unavailable', { range: translate(range.label) }) : ''
  return (
    <>
      <div className="chart-area" aria-busy={candles.length > 0 && status === 'loading'}>
        <RoundChart key={selected?.code} candles={candles} now={now} range={shown} isLoading={isLoading} targetPrice={targetPrice} onPoint={onPoint} />
        <p className="chart-note" role="status">{note}</p>
      </div>
      <Ranges ranges={ranges} selected={range} onSelect={setRange} onSwitch={setRanges} />
    </>
  )
}

/** round 缺省时资金池未知：保留原设计的比例条，两段等宽只是占位，文字显示 --%。 */
function Pool({ round }: { round?: Pools }) {
  return (
    <section className="pool" aria-label={translate('round.pool')}>
      <p className="pool-row">
        <span className="tone-up">
          {round ? `${round.up[0]} · ${round.up[1]}%` : '-- · --%'}
        </span>
        <span className="tone-down">
          {round ? `${round.down[0]} · ${round.down[1]}%` : '-- · --%'}
        </span>
      </p>
      <p className="pool-bar">
        <span className="up" style={{ flexGrow: round?.up[1] ?? 1 }} />
        <span className="down" style={{ flexGrow: round?.down[1] ?? 1 }} />
      </p>
      <p className="pool-row">
        <span className="tone-up">
          <Icon src={assets.iconArrowUp} size={17} />
          {translate('common.up')}
        </span>
        <span className="tone-down">
          <Icon src={assets.iconArrowDownRed} size={17} />
          {translate('common.down')}
        </span>
      </p>
    </section>
  )
}

type Step = 'amount' | 'confirm' | 'wallet'

function PayoutAddress() {
  return (
    <div className="confirm-address">
      <dt>{translate('trade.payoutAddress')}</dt>
      <dd>
        <span>{translate('common.unknown')}</span>
        <button type="button" className="copy-address" aria-label={translate('trade.copyAddress')} disabled>
          <Icon src={assets.iconCopy} size={16} />
        </button>
      </dd>
    </div>
  )
}

/** base、quoteSymbol 为当前行情的交易对。 */
function TradeSheet({ side, base, quoteSymbol, target, closesIn, onClose }: {
  side: Side
  base: string
  quoteSymbol: string
  /** 目标价的展示文字。 */
  target: string
  closesIn: string
  onClose: () => void
}) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('amount')
  const [amount, setAmount] = useState('100')

  // 返回修改时直接聚焦金额，确认和等待步骤从标题开始。
  useEffect(() => {
    if (step === 'amount') amountRef.current?.focus()
    else titleRef.current?.focus()
  }, [step])

  const cents = toCents(amount)
  const valid = cents != null && cents > 0n
  const amountText = cents == null ? '' : formatCents(cents)
  const short = amount.replace(/\.$/, '')

  return (
    <Sheet titleId="sheet-title" className={`sheet-${step}`} isLocked={step === 'wallet'} onClose={onClose}>
      <div className="sheet-body">
        <span className="sheet-handle" />
        {step === 'amount' && (
          <>
            <header className="sheet-head">
              <span className="slot" />
              <h2 id="sheet-title">
                {translate(sideLabel[side])} <span className="latin">{base}</span>
              </h2>
              <span className="slot" />
            </header>
            <div className="sheet-main">
              <p className="sheet-line">
                <span>{translate('trade.amount')}</span>
                <span className="tone-brand">{translate('trade.closesIn', { time: closesIn })}</span>
              </p>
              <label className="amount-input">
                <input
                  ref={amountRef}
                  value={amount}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={translate('trade.amountInput')}
                  aria-describedby="amount-hint"
                  onChange={(event) => {
                    if (isAmountDraft(event.target.value)) setAmount(event.target.value)
                  }}
                />
                <span className="amount-unit">
                  <Icon src={assets.tokenUsdt} size={24} />
                  USDT
                </span>
              </label>
              <p className="available">
                <Icon src={assets.iconWalletMuted} size={17} />
                <span id="amount-hint"><span className="sr-only">{translate('trade.available')} </span>-- USDT</span>
              </p>
              <div className="divider full" />
              <dl className="sheet-rows">
                <div>
                  <dt>{translate('common.target')}</dt>
                  <dd>{target}</dd>
                </div>
                <div>
                  <dt>{translate('trade.network')}</dt>
                  <dd>
                    <Icon src={assets.tokenTon} size={16} />
                    TON
                  </dd>
                </div>
                <div>
                  <dt>{translate('common.fee')}</dt>
                  <dd>{translate('common.unknown')}</dd>
                </div>
                <div>
                  <dt>{translate('trade.payout')}</dt>
                  <dd className="strong">{translate('common.unknown')}</dd>
                </div>
              </dl>
              <p className="caution">
                <Icon src={assets.iconNotice} size={15} />
                {translate('trade.payoutNote')}
              </p>
            </div>
            <div className="sheet-dock">
              <button type="button" className={`primary ${side}`} disabled={!valid} onClick={() => setStep('confirm')}>
                {translate('trade.review')}
              </button>
            </div>
          </>
        )}
        {step === 'confirm' && (
          <>
            <header className="sheet-head">
              <button type="button" className="icon-button soft" aria-label={translate('trade.backToAmount')} onClick={() => setStep('amount')}>
                <span>
                  <Icon src={assets.iconArrowLeft} size={22} />
                </span>
              </button>
              <h2 id="sheet-title" ref={titleRef} tabIndex={-1}>
                {translate('trade.confirmTitle')}
              </h2>
              <span className="slot" />
            </header>
            <div className="sheet-main">
              <div className="confirm-pair">
                <div className="confirm-logo">
                  <Pair base={base} size={44} />
                  <span className={`confirm-direction ${side}`} role="img" aria-label={translate(sideLabel[side])}>
                    <Icon src={side === 'up' ? assets.confirmUp : assets.confirmDown} size={20} />
                    <Icon src={assets.iconConfirmDirection} size={11} />
                  </span>
                </div>
                {base} / {quoteSymbol}
              </div>
              <p className="confirm-amount">
                {amountText}
                <span>USDT</span>
              </p>
              <div className="divider full" />
              <dl className="sheet-rows confirm-rows">
                <div><dt>{translate('common.target')}</dt><dd>{target}</dd></div>
                <div><dt>{translate('trade.round')}</dt><dd>{translate('common.unknown')}</dd></div>
                <div><dt>{translate('common.fee')}</dt><dd>{translate('common.unknown')}</dd></div>
                <div><dt>{translate('trade.payout')}</dt><dd>{translate('common.unknown')}</dd></div>
                <div><dt>{translate('trade.networkFee')}</dt><dd>{translate('common.unknown')}</dd></div>
                <PayoutAddress />
              </dl>
            </div>
            <div className="sheet-dock">
              <button type="button" className={`primary ${side}`} onClick={() => setStep('wallet')}>
                {translate('trade.confirm', { side: translate(sideLabel[side]) })} · <span className="latin">{short} USDT</span>
              </button>
            </div>
          </>
        )}
        {step === 'wallet' && (
          <>
            <header className="sheet-head">
              <h2 id="sheet-title" ref={titleRef} tabIndex={-1} className="heading">
                {translate('trade.awaitingSignature')}
              </h2>
            </header>
            <div className="sheet-main wallet-wait" role="status">
              <span className="wait-mark">
                <Icon src={assets.iconWallet} size={32} />
              </span>
              <p className="wait-amount">{amountText} USDT</p>
              <p className="wait-meta">
                <span className="latin">{base} / {quoteSymbol}</span>  ·  {translate(sideLabel[side])}  ·  <span className="latin">TON</span>
              </p>
              <p className="wait-copy">{translate('trade.signatureNote')}</p>
              <p className="fine">{translate('trade.demoNote')}</p>
            </div>
            <div className="sheet-dock">
              <button type="button" className="primary soft" onClick={onClose}>
                {translate('trade.backToMarket')}
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}

export function RoundScreen({ phase, pair }: Omit<Extract<Screen, { kind: 'round' }>, 'kind'>) {
  const { push, tab } = useNav()
  const [sheet, setSheet] = useState<Side | null>(null)
  const [isChoosingPair, setIsChoosingPair] = useState(false)
  const withWallet = useWalletPrompt()
  const open = phase === 'open'
  const down = phase.endsWith('down')
  const settling = phase.startsWith('settling')
  const side: Side = down ? 'down' : 'up'
  const sealed = down ? sampleClosedDown : sampleClosed
  const round = open ? undefined : sealed
  // 刷新后地址里没有交易对，沿用刚才看的那个；第一次打开时用行情列表的第一个。
  const [recentPair] = useState(() => readRecentPairs().at(0))
  const market = useRoundMarket(pair ?? recentPair, open)
  const { selected, data, isLoading } = market
  const { closesIn, roundStart } = useCloseCountdown(open)
  const sampleLiveTarget = useSampleTarget(open ? selected?.code : undefined, roundStart)
  const targetText = sampleLiveTarget ? formatUsd(sampleLiveTarget) : translate('common.unknown')
  const isTargetLoading = isLoading || (!!data && sampleLiveTarget === undefined)
  /** 指针或手指在走势图上时，当前价格、涨跌幅和涨跌额改为竖线处的值（参考价不变），涨跌后显示那一刻的时间。 */
  const [point, setPoint] = useState<ChartPoint>()
  const pointChange = point && getChangeAt(point.price, data)
  const tone = trendTone[getTrend((pointChange ?? data)?.change ?? null)]
  const base = open ? selected?.base ?? '--' : 'SOL'
  const quoteSymbol = open ? selected?.quote ?? '--' : 'USDT'
  const roundBack = () => tab(open || !down ? 'market' : 'orders')
  const isNativeBack = useTelegramBack(roundBack)
  const headRef = useRef<HTMLElement>(null)
  useQuoteFlight(headRef, open)

  // 只记录真实行情中打开过的交易对；演示用的封盘和结算页没有 selected。
  const { code, base: selectedBase, quote: selectedQuote } = selected ?? {}
  useEffect(() => {
    if (code && selectedBase && selectedQuote) saveRecentPair({ code, base: selectedBase, quote: selectedQuote })
  }, [code, selectedBase, selectedQuote])

  // 原型演示：按 Figma 原型的延时（封盘 10 秒、结算 5 秒）切换到下一状态。示例数据，不代表真实结算。
  useEffect(() => {
    if (open) return
    const next: Screen = settling
      ? { kind: 'order', id: down ? 'lost' : 'settled' }
      : { kind: 'round', phase: down ? 'settling-down' : 'settling' }
    const timer = window.setTimeout(() => push(next), settling ? 5000 : 10000)
    return () => window.clearTimeout(timer)
  }, [open, settling, down, push])

  // 当前价格和涨跌各画两份：原处，和上滑后移入标题栏右侧的一份。
  const livePrice = isLoading ? <Skeleton>$00,000.00</Skeleton> : point ? <FitText>{formatUsd(point.price)}</FitText> : <Ticker text={formatUsd(data?.price)} />
  const liveChange = isLoading ? <Skeleton>00.00% +$000.00</Skeleton> : (
    // 原设计此处为本轮涨跌；按项目负责人 2026-12-22 的决定显示接口的涨跌幅和涨跌额。
    <>
      <span className={{ up: 'pill', down: 'pill down', muted: 'pill tone-muted' }[tone]}>
        {tone !== 'muted' && <Icon src={tone === 'up' ? assets.iconArrowUp : assets.iconArrowDownRed} size={12} />}
        {pointChange ? formatPercent(pointChange.changePercent) : data ? <Change pair={data} mark={noMark} /> : '--'}
      </span>
      <span className={`tone-${tone}`}>
        {pointChange ? formatDelta(pointChange.change) : <Ticker text={formatDelta(data?.change)} />}
      </span>
    </>
  )

  const dock = open ? (
    <div className="dock direction-dock">
      <button type="button" className="primary up" onClick={() => withWallet(() => setSheet('up'))}>
        <Icon src={assets.iconArrowUpWhite} size={22} />
        {translate('common.up')}
      </button>
      <button type="button" className="primary down" onClick={() => withWallet(() => setSheet('down'))}>
        <Icon src={assets.iconArrowDownWhite} size={22} />
        {translate('common.down')}
      </button>
    </div>
  ) : (
    <div className="dock progress-dock">
      <p className="progress" role="status">
        <Icon src={settling ? assets.iconHourglassMuted : assets.iconLock} size={20} />
        {settling ? translate('round.settling') : translate('round.closed')}
      </p>
      <p className="fine center">{settling ? translate('round.settlingNote') : translate('round.closedNote')}</p>
    </div>
  )

  return (
    <Phone dock={dock}>
      {/* 固定在页面顶部，名称居中。Telegram 原生返回接管时没有页面返回键，交易对图标移到左侧（native-back）。 */}
      <header ref={headRef} className={isNativeBack ? 'round-head native-back' : 'round-head'}>
        {!isNativeBack && (
          <button type="button" className="icon-button" aria-label={translate('common.back')} onClick={roundBack}>
            <Icon src={assets.iconArrowLeft} size={20} />
          </button>
        )}
        <h1 className="round-title">
          <button type="button" className="round-pair" onClick={() => setIsChoosingPair(true)}>
            <Pair base={base} size={34} />
            <span className="round-name">
              <span>
                {base} / {quoteSymbol}<span className="sr-only">{translate('round.changePair')}</span>
              </span>
              <Icon src={assets.iconCaretDown} size={16} />
            </span>
          </button>
        </h1>
        <div className="round-side">
          <button type="button" className="chip" onClick={() => openLink(getLinks().rules)}>
            <Icon src={assets.iconClock} size={15} />
            <span>
              {translateNodes('round.length', { count: <span className="num">5</span> })}<span className="sr-only">{translate('round.rules')}</span>
            </span>
          </button>
          {open && (
            <span className="round-quote" aria-hidden="true">
              <b>{livePrice}</b>
              <small>{liveChange}</small>
            </span>
          )}
        </div>
      </header>
      <div className={open ? 'round-panel' : 'round-panel sealed'}>
        <section className="price">
          <p className="price-label">{translate('round.currentPrice')}<span className="sr-only"><Loading>{isLoading ? translate('quote.loading') : ''}</Loading></span></p>
          <p className="price-row">
            <span className="price-now">
              {open ? livePrice : <FitText>{formatUsd(sealed.price)}</FitText>}
            </span>
            {open && (
              <span className="countdown">
                <Icon src={assets.iconHourglass} size={16} />
                <span className="sr-only">{translate('round.closesIn')}</span>
                {closesIn}
              </span>
            )}
          </p>
          <p className={open ? 'price-change sm' : 'price-change'}>
            {open ? liveChange : (
              <>
                <span className="pill">
                  <Icon src={assets.iconArrowUp} size={14} />
                  {sealed.change}
                </span>
                <span className="tone-up">{formatDelta(sealed.delta)}</span>
              </>
            )}
            {open ? point && <span className="price-ref">{point.time}</span>
              : <span className="price-ref">{settling ? translate('common.finalPrice') : translate('round.versusTarget')}</span>}
          </p>
          {open ? <LiveMarket market={market} targetPrice={sampleLiveTarget ?? null} onPoint={setPoint} /> : (
            <>
              <Chart phase={phase} />
              <Ranges selected={chartRanges[0]} />
            </>
          )}
        </section>
      </div>
      <div className="phone-body round-body">
        <section className="summary" aria-label={translate('round.overview')}>
          <p>
            <span className="overline">
              <Icon src={assets.iconTarget} size={14} />
              {translate('common.target')}
              {/* 上滑后代替当前价格右侧的倒计时，读屏只读那一份。 */}
              {open && (
                <span className="summary-countdown" aria-hidden="true">
                  <Icon src={assets.iconHourglass} size={12} />
                  {closesIn}
                </span>
              )}
            </span>
            <b>{!open ? <FitText>{formatUsd(sampleTarget)}</FitText> : isTargetLoading ? <Skeleton>$00,000.00</Skeleton> : <Ticker text={targetText} />}</b>
          </p>
          <i />
          <p>
            <span className="overline">
              <Icon src={assets.iconMoneyBag} size={14} />
              {translate('round.totalPool')}
            </span>
            <b>{round?.pool ?? '-- USDT'}</b>
          </p>
        </section>
        <Pool round={round} />
        {open ? (
          <table className="history" aria-label={translate('round.recentOrders')}>
            <thead>
              <tr>
                <th>{translate('round.address')}</th>
                <th>{translate('round.time')}</th>
                <th>{translate('round.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {/* 没有订单来源：保留原设计的 5 行，不显示示例订单。 */}
              {[0, 1, 2, 3, 4].map((row) => (
                <tr key={row}>
                  <td>--</td>
                  <td>--:--</td>
                  <td>--</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <button
            type="button"
            className="my-order"
            onClick={() => push({ kind: 'order', id: down ? 'accepted-down' : 'accepted' })}
          >
            <span className="my-order-head">
              <span>
                {translate('round.myOrder')}
                <SidePill side={side} />
              </span>
              <b>100.00 USDT</b>
            </span>
            <span className="detail">
              <span className="k">{settling ? translate('round.settlesAt') : translate('common.finalPriceAt')}</span>
              <span className="v">{settling ? '12:05:05 UTC' : '12:05:00 UTC'}</span>
            </span>
          </button>
        )}
      </div>
      {isChoosingPair && (
        <Sheet titleId="pairs-title" className="pairs-sheet" onClose={() => setIsChoosingPair(false)}>
          <div className="sheet-body">
            <span className="sheet-handle" />
            <header className="sheet-head">
              <span className="slot" />
              {/* 弹层打开时焦点落在标题上：不落在搜索框，手机不会马上弹出键盘；也不落在关闭按钮，不画出焦点框。 */}
              <h2 id="pairs-title" tabIndex={-1}>{translate('common.selectPair')}</h2>
              <RoundButton label={translate('common.close')} onClick={() => setIsChoosingPair(false)}>
                <Icon src={assets.iconX} size={20} />
              </RoundButton>
            </header>
            <PairPicker
              onPick={(next) => {
                setIsChoosingPair(false)
                push({ kind: 'round', phase: 'open', pair: next })
              }}
            />
          </div>
        </Sheet>
      )}
      {sheet && <TradeSheet side={sheet} base={base} quoteSymbol={quoteSymbol} target={targetText} closesIn={closesIn} onClose={() => setSheet(null)} />}
    </Phone>
  )
}
