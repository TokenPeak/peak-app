import { useEffect, useRef, useState } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Pair, Phone, SidePill } from '../ui/chrome.tsx'
import type { Side } from '../ui/chrome.tsx'
import { formatCents, isAmountDraft, toCents } from '../amount.ts'
import { sampleAddress, sampleBalance } from '../sample.ts'
import { useNav } from '../nav.tsx'
import type { RoundPhase, Screen } from '../routes.ts'
import { useTelegramBack } from '../telegram.ts'

type Round = {
  price: string
  change: string
  delta: string
  pool: string
  up: [string, number]
  down: [string, number]
}

// Figma 02、07/08、33/34 的示例行情（SOL / USDT 5 分钟一轮）。
// 02 和下单画板的目标价不同，同一轮统一采用确认单和订单详情中的价格。
const sampleTarget = '$100.00'
const sampleOpen: Round = {
  price: '$104.80',
  change: '+4.80%',
  delta: '+$4.80',
  pool: '500.00 USDT',
  up: ['400.00', 80],
  down: ['100.00', 20],
}
const sampleClosed: Round = {
  price: '$103.00',
  change: '+3.00%',
  delta: '+3.00',
  pool: '600.00 USDT',
  up: ['500.00', 83],
  down: ['100.00', 17],
}
const sampleClosedDown: Round = { ...sampleClosed, up: ['400.00', 67], down: ['200.00', 33] }

const sampleHistory = [
  { token: assets.tokenEth, address: '0x8a...3f2c', time: '12:03', side: 'up', amount: '100.00' },
  { token: assets.tokenBnb, address: '0x71...9b4e', time: '12:02', side: 'down', amount: '50.00' },
  { token: assets.tokenTon, address: 'EQC2...7d8a', time: '12:01', side: 'up', amount: '25.00' },
  { token: assets.tokenTon, address: 'EQC2...7d8a', time: '12:01', side: 'up', amount: '25.00' },
  { token: assets.tokenTon, address: 'EQC2...7d8a', time: '12:01', side: 'up', amount: '25.00' },
] as const

// 示例报价只对应 100 USDT；其他金额的费用与收益未知，不推算。
const sampleQuote: Record<Side, { fee: string; payout: string }> = {
  up: { fee: '0.20', payout: '119.80' },
  down: { fee: '2.00', payout: '298.00' },
}

const sideLabel: Record<Side, string> = { up: '看涨', down: '看跌' }
const arrow: Record<Side, string> = { up: assets.iconArrowUp, down: assets.iconArrowDownRed }

const yLabels = ['$107.00', '$105.00', '$103.00', '$101.00', '$99.00']
const xLabels = ['12:00', '12:01', '12:02', '12:03', '12:04', '12:05']

function Chart({ phase }: { phase: RoundPhase }) {
  const live = phase === 'open'
  const ended = phase.startsWith('settling')
  return (
    <div className={live ? 'chart live' : 'chart'} role="img" aria-label="本轮价格走势示意图">
      {yLabels.map((label) => (
        <span key={label} className="chart-y">
          <i />
          {label}
        </span>
      ))}
      {live ? (
        <>
          <Icon className="chart-target" src={assets.chartTargetLine} size={292} height={1} />
          <Icon className="chart-line" src={assets.chartPriceLine} size={177} height={126} />
          <span className="chart-cross" />
        </>
      ) : (
        <img className="chart-full" src={ended ? assets.chartEnded : assets.chartLocked} alt="" width={350} height={210} />
      )}
      <span className={live ? 'chart-dot' : ended ? 'chart-dot ended' : 'chart-dot locked'} />
      <span className="chart-tag">目标价</span>
      <span className="chart-x">
        {xLabels.map((label) => (
          <span key={label} className={live && label === '12:03' ? 'tone-brand' : undefined}>
            {label}
          </span>
        ))}
      </span>
    </div>
  )
}

function Ranges() {
  // 仅展示设计中的时间范围控件；示例图表不随范围变化，因此不做成可操作控件。
  return (
    <div className="ranges" aria-hidden="true">
      <span className="ranges-track">
        {['1分钟', '5分钟', '15分钟', '1小时', '4小时', '1天'].map((label, index) => (
          <span key={label} className={index === 0 ? 'on' : undefined}>
            {label}
          </span>
        ))}
      </span>
      <span className="ranges-k">
        <Icon src={assets.iconCandlestick} size={17} />
      </span>
    </div>
  )
}

function Pool({ round }: { round: Round }) {
  return (
    <section className="pool" aria-label="本轮资金池（资金比例，不是胜率）">
      <p className="pool-row">
        <span className="tone-up">
          {round.up[0]} · {round.up[1]}%
        </span>
        <span className="tone-down">
          {round.down[0]} · {round.down[1]}%
        </span>
      </p>
      <p className="pool-bar">
        <span className="up" style={{ flexGrow: round.up[1] }} />
        <span className="down" style={{ flexGrow: round.down[1] }} />
      </p>
      <p className="pool-row">
        <span className="tone-up">
          <Icon src={assets.iconArrowUp} size={17} />
          看涨
        </span>
        <span className="tone-down">
          <Icon src={assets.iconArrowDownRed} size={17} />
          看跌
        </span>
      </p>
    </section>
  )
}

type Step = 'amount' | 'confirm' | 'wallet'

function PayoutAddress() {
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle')
  const [first, last] = sampleAddress

  async function copyAddress() {
    setCopyState('copying')
    try {
      await navigator.clipboard.writeText(sampleAddress.join(''))
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <div className="confirm-address">
      <dt>收款地址</dt>
      <dd>
        <span>
          <strong>{first.slice(0, 6)}</strong>{first.slice(6)}
          <br />
          {last.slice(0, -6)}<strong>{last.slice(-6)}</strong>
        </span>
        <button
          type="button"
          className="copy-address"
          aria-label="复制完整收款地址"
          disabled={copyState === 'copying'}
          aria-busy={copyState === 'copying'}
          onClick={copyAddress}
        >
          <Icon src={assets.iconCopy} size={16} />
        </button>
        <span className="copy-feedback" role="status">
          {copyState === 'copied' && '收款地址已复制'}
          {copyState === 'failed' && '复制失败，请重试或手动复制'}
        </span>
      </dd>
    </div>
  )
}

function TradeSheet({ side, onClose }: { side: Side; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('amount')
  const [amount, setAmount] = useState('100')

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  // 返回修改时直接聚焦金额，确认和等待步骤从标题开始。
  useEffect(() => {
    if (step === 'amount') amountRef.current?.focus()
    else titleRef.current?.focus()
  }, [step])

  function closeSheet() {
    ref.current?.close()
    onClose()
  }

  const cents = toCents(amount)
  const over = cents != null && cents > (toCents(sampleBalance) ?? 0n)
  const valid = cents != null && cents > 0n && !over
  const amountText = cents == null ? '' : formatCents(cents)
  const quote = cents === 10000n ? sampleQuote[side] : null
  const short = amount.replace(/\.$/, '')

  return (
    <dialog
      ref={ref}
      className={`sheet sheet-${step}`}
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        if (step !== 'wallet') closeSheet()
      }}
      onClick={(event) => {
        if (event.target === ref.current && step !== 'wallet') closeSheet()
      }}
    >
      <div className="sheet-body">
        <span className="sheet-handle" />
        {step === 'amount' && (
          <>
            <header className="sheet-head">
              <span className="slot" />
              <h2 id="sheet-title">
                {sideLabel[side]} <span className="latin">SOL</span>
              </h2>
              <span className="slot" />
            </header>
            <div className="sheet-main">
              <p className="sheet-line">
                <span>下单金额</span>
                <span className="tone-brand">01:50 后封盘</span>
              </p>
              <label className={over ? 'amount-input over' : 'amount-input'}>
                <input
                  ref={amountRef}
                  value={amount}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label="下单金额（USDT）"
                  aria-invalid={over}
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
                <span id="amount-hint" className={over ? 'tone-down' : undefined} aria-live="polite">
                  {over ? '余额不足' : <><span className="sr-only">示例可用余额 </span>{sampleBalance} USDT</>}
                </span>
              </p>
              <div className="divider full" />
              <dl className="sheet-rows">
                <div>
                  <dt>目标价</dt>
                  <dd>{sampleTarget}</dd>
                </div>
                <div>
                  <dt>下单网络</dt>
                  <dd>
                    <Icon src={assets.tokenTon} size={16} />
                    TON
                  </dd>
                </div>
                <div>
                  <dt>手续费</dt>
                  <dd>{quote?.fee ?? '未知'}</dd>
                </div>
                <div>
                  <dt>预估收益</dt>
                  <dd className="strong">{quote?.payout ?? '未知'}</dd>
                </div>
              </dl>
              <p className="caution">
                <Icon src={assets.iconNotice} size={15} />
                含本金，实际金额按封盘时的资金池计算。费率与收益为报价币种。
              </p>
            </div>
            <div className="sheet-dock">
              <button type="button" className={`primary ${side}`} disabled={!valid} onClick={() => setStep('confirm')}>
                核对订单
              </button>
            </div>
          </>
        )}
        {step === 'confirm' && (
          <>
            <header className="sheet-head">
              <button type="button" className="icon-button soft" aria-label="返回修改金额" onClick={() => setStep('amount')}>
                <span>
                  <Icon src={assets.iconArrowLeft} size={22} />
                </span>
              </button>
              <h2 id="sheet-title" ref={titleRef} tabIndex={-1}>
                确认订单
              </h2>
              <span className="slot" />
            </header>
            <div className="sheet-main">
              <div className="confirm-pair">
                <div className="confirm-logo">
                  <Pair size={44} />
                  <span className={`confirm-direction ${side}`} role="img" aria-label={sideLabel[side]}>
                    <Icon src={side === 'up' ? assets.confirmUp : assets.confirmDown} size={20} />
                    <Icon src={assets.iconConfirmDirection} size={11} />
                  </span>
                </div>
                SOL / USDT
              </div>
              <p className="confirm-amount">
                {amountText}
                <span>USDT</span>
              </p>
              <div className="divider full" />
              <dl className="sheet-rows confirm-rows">
                <div><dt>目标价</dt><dd>{sampleTarget}</dd></div>
                <div><dt>轮期</dt><dd>12:00:00 至 12:05:00</dd></div>
                <div><dt>手续费</dt><dd>{quote?.fee ?? '未知'}</dd></div>
                <div><dt>预估收益</dt><dd>{quote?.payout ?? '未知'}</dd></div>
                <div><dt>网络费</dt><dd>≈ 0.04 TON <span>($0.08)</span></dd></div>
                <PayoutAddress />
              </dl>
            </div>
            <div className="sheet-dock">
              <button type="button" className={`primary ${side}`} onClick={() => setStep('wallet')}>
                确认{sideLabel[side]} · <span className="latin">{short} USDT</span>
              </button>
            </div>
          </>
        )}
        {step === 'wallet' && (
          <>
            <header className="sheet-head">
              <h2 id="sheet-title" ref={titleRef} tabIndex={-1} className="heading">
                等待钱包签名
              </h2>
            </header>
            <div className="sheet-main wallet-wait" role="status">
              <span className="wait-mark">
                <Icon src={assets.iconWallet} size={32} />
              </span>
              <p className="wait-amount">{amountText} USDT</p>
              <p className="wait-meta">
                <span className="latin">SOL / USDT</span>  ·  {sideLabel[side]}  ·  <span className="latin">TON</span>
              </p>
              <p className="wait-copy">请在钱包中确认，签名后等待链上受理。</p>
              <p className="fine">示例流程：不会唤起钱包，也不会发起交易。</p>
            </div>
            <div className="sheet-dock">
              <button type="button" className="primary soft" onClick={closeSheet}>
                返回行情
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}

export function RoundScreen({ phase }: { phase: RoundPhase }) {
  const { push, tab } = useNav()
  const [sheet, setSheet] = useState<Side | null>(null)
  const open = phase === 'open'
  const down = phase.endsWith('down')
  const settling = phase.startsWith('settling')
  const side: Side = down ? 'down' : 'up'
  const round = open ? sampleOpen : down ? sampleClosedDown : sampleClosed
  const roundBack = () => tab(open || !down ? 'market' : 'orders')
  const isNativeBack = useTelegramBack(roundBack)

  // 原型演示：按 Figma 原型的延时（封盘 10 秒、结算 5 秒）切换到下一状态。示例数据，不代表真实结算。
  useEffect(() => {
    if (open) return
    const next: Screen = settling
      ? { kind: 'order', id: down ? 'lost' : 'settled' }
      : { kind: 'round', phase: down ? 'settling-down' : 'settling' }
    const timer = window.setTimeout(() => push(next), settling ? 5000 : 10000)
    return () => window.clearTimeout(timer)
  }, [open, settling, down, push])

  const dock = open ? (
    <div className="dock direction-dock">
      <button type="button" className="primary up" onClick={() => setSheet('up')}>
        <Icon src={assets.iconArrowUpWhite} size={22} />
        看涨
      </button>
      <button type="button" className="primary down" onClick={() => setSheet('down')}>
        <Icon src={assets.iconArrowDownWhite} size={22} />
        看跌
      </button>
    </div>
  ) : (
    <div className="dock progress-dock">
      <p className="progress" role="status">
        <Icon src={settling ? assets.iconHourglassMuted : assets.iconLock} size={20} />
        {settling ? '结算中' : '本轮已封盘'}
      </p>
      <p className="fine center">{settling ? '正在核对结束价和有效订单' : '价格仍在变化，等待本轮到期'}</p>
    </div>
  )

  return (
    <Phone dock={dock}>
      <div className={open ? 'round-panel' : 'round-panel sealed'}>
        <header className="round-head">
          {isNativeBack ? (
            <div className="icon-button" />
          ) : (
            <button type="button" className="icon-button" aria-label="返回" onClick={roundBack}>
              <Icon src={assets.iconArrowLeft} size={20} />
            </button>
          )}
          <h1 className="round-title">
            <button type="button" className="round-pair" onClick={() => push({ kind: 'pairs' })}>
              <Pair size={34} />
              <span>
                SOL / USDT<span className="sr-only">，切换交易对</span>
              </span>
              <Icon src={assets.iconCaretDown} size={16} />
            </button>
          </h1>
          <button type="button" className="chip" onClick={() => push({ kind: 'rules' })}>
            <Icon src={assets.iconClock} size={15} />
            <span>
              <span className="num">5</span> 分钟<span className="sr-only">一轮，查看规则</span>
            </span>
          </button>
        </header>
        <section className="price">
          <p className="price-label">当前价格</p>
          <p className="price-row">
            <span className="price-now">{round.price}</span>
            {open && (
              <span className="countdown">
                <Icon src={assets.iconHourglass} size={16} />
                <span className="sr-only">距封盘</span>
                01:50
              </span>
            )}
          </p>
          <p className={open ? 'price-change sm' : 'price-change'}>
            <span className="pill">
              <Icon src={assets.iconArrowUp} size={open ? 12 : 14} />
              {round.change}
            </span>
            <span className="tone-up">{round.delta}</span>
            {!open && <span className="price-ref">{settling ? '结束价' : '较目标价'}</span>}
          </p>
          <Chart phase={phase} />
          <Ranges />
        </section>
      </div>
      <div className="phone-body round-body">
        <section className="summary" aria-label="本轮概况">
          <p>
            <span className="overline">
              <Icon src={assets.iconTarget} size={14} />
              目标价
            </span>
            <b>{sampleTarget}</b>
          </p>
          <i />
          <p>
            <span className="overline">
              <Icon src={assets.iconMoneyBag} size={14} />
              总资产
            </span>
            <b>{round.pool}</b>
          </p>
        </section>
        <Pool round={round} />
        {open ? (
          <table className="history" aria-label="本轮最近订单">
            <thead>
              <tr>
                <th>地址</th>
                <th>时间</th>
                <th>金额</th>
              </tr>
            </thead>
            <tbody>
              {sampleHistory.map((row, index) => (
                <tr key={index}>
                  <td>
                    <Icon src={row.token} size={18} />
                    {row.address}
                  </td>
                  <td>{row.time}</td>
                  <td>
                    <Icon src={arrow[row.side]} size={13} />
                    <span className="sr-only">{sideLabel[row.side]}</span>
                    {row.amount}
                  </td>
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
                我的订单
                <SidePill side={side} />
              </span>
              <b>100.00 USDT</b>
            </span>
            <span className="detail">
              <span className="k">{settling ? '预计结算' : '到期取价'}</span>
              <span className="v">{settling ? '12:05:05 UTC' : '12:05:00 UTC'}</span>
            </span>
          </button>
        )}
      </div>
      {sheet && <TradeSheet side={sheet} onClose={() => setSheet(null)} />}
    </Phone>
  )
}
