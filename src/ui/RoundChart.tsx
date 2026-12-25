import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import type { Candle } from '../api/marketApi.ts'
import { getPriceAt, isSettled, makeFrame, stepFrame } from '../chartMotion.ts'
import { currentCurrency } from '../currency.ts'
import {
  chartRanges, formatCandleTime, formatLatest, formatTick, formatTime, formatUsd, getChartTarget, getLineCandles, getRangeStart, groupCandles, holdPrices, toSmoothPath,
} from '../market.ts'
import { playTap } from '../telegram.ts'
import type { ChartRange, ChartTarget, Point } from '../market.ts'
import { Skeleton } from './chrome.tsx'
import { translate } from '../language.ts'

/** 可能被服务端修正的末尾几根单独绘制，其余折线只在数据更新时重算，动画逐帧只改变换矩阵。 */
const tailCount = 12

/** 从当前画面平滑过渡到 target，数据中断、停下后不再占用动画帧。系统要求减少动态效果时直接到位。 */
function useChartFrame(target: ChartTarget) {
  const [frame, setFrame] = useState(() => makeFrame(target))
  const latest = useRef(frame)
  const drawnAt = useRef<number | null>(null)

  useEffect(() => {
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let isActive = true
    let request = requestAnimationFrame(function draw(now) {
      const seconds = drawnAt.current === null ? 0 : (now - drawnAt.current) / 1000
      const next = isReduced ? makeFrame(target, true) : stepFrame(latest.current, target, seconds)
      const isDone = isSettled(next, target)
      latest.current = next
      drawnAt.current = isDone ? null : now
      // 在本帧内提交，避免 React 把更新推迟到下一帧造成抖动。
      flushSync(() => setFrame(next))
      // flushSync 会先执行上一次提交留下的副作用：非紧急的更新（例如目标价到达）提交后，React 先让浏览器绘制再执行副作用，
      // 这一帧常常落在两者之间。其中就有本循环的清理，而 cancelAnimationFrame 取消不了正在执行的这一帧；不检查 isActive
      // 的话旧循环会继续请求下一帧，一直把窗口和纵轴拉回旧的目标，与新循环争夺画面。
      if (isActive && !isDone) request = requestAnimationFrame(draw)
    })
    return () => {
      isActive = false
      cancelAnimationFrame(request)
    }
  }, [target])

  return frame
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

/** 竖线所在处的价格和时间，已格式化；竖线处还没有数据时价格为 --。 */
/** price 为竖线处的价格字符串（未加 $ 和千位分隔），没有价格时为 null。 */
export type ChartPoint = { price: string | null; time: string }

/** 绘图区高度，趋势图和蜡烛图相同，与 peak.css 一致。 */
const plotHeight = 145.2
/** 动画中画面最多比数据慢 2 秒。1 秒蜡烛的右端提前这么多，最新一根一出现就在图内。 */
const leadSeconds = 2

type LiveChartProps = {
  /** 服务端的 K 线；没有成交的秒没有对应的一根。 */
  candles: Candle[]
  /** 行情服务此刻的时间，图表的右端。没有新成交时价格保持不变，图表照常前进。 */
  now: number
  range: ChartRange
  targetPrice: string | null
  onPoint: (point: ChartPoint | undefined) => void
}

function LiveChart({ candles: trades, now, range, targetPrice, onPoint }: LiveChartProps) {
  const { seconds, tickSeconds, barSeconds = 0 } = range
  // 坐标都是美元价，只有刻度按所选货币取整，文字由 formatUsd 换算。
  const { rate } = currentCurrency()
  const isCandle = barSeconds > 0
  // 蜡烛图合并最近一个时间范围的 K 线，另多一根在窗口前进时从左边移出。
  const bars = useMemo(() => (isCandle ? groupCandles(trades, barSeconds, getRangeStart(now, range), now) : []), [isCandle, trades, barSeconds, range, now])
  const candles = useMemo(() => holdPrices(trades, now), [trades, now])
  // 纵轴包含目标价，目标价线和标签总在图内。趋势图把它固定在正中间；蜡烛图只保证包含它，其余高度都留给蜡烛。
  // 蜡烛图的纵轴包含影线，窗口右端是最新一根的结束时间，最新一根完整显示在最右边。
  const [heldHeight, setHeldHeight] = useState(0)
  const target = useMemo(() => {
    const include = targetPrice === null ? undefined : Number(targetPrice)
    if (!isCandle) return getChartTarget(candles, seconds, include, false, rate, heldHeight)
    const candleTarget = getChartTarget(bars, seconds, include, true, rate)
    return { ...candleTarget, to: candleTarget.last.time + (barSeconds === 1 ? 1 + leadSeconds : barSeconds), span: seconds, tickSeconds }
  }, [isCandle, candles, bars, seconds, tickSeconds, barSeconds, targetPrice, rate, heldHeight])
  if (!isCandle && target.height !== heldHeight) setHeldHeight(target.height)
  const frame = useChartFrame(target)
  /** 指针在绘图区内的横向位置，0 到 1；plotWidth 为当时绘图区的宽度（像素）。 */
  const [hover, setHover] = useState<number | null>(null)
  const [plotWidth, setPlotWidth] = useState(0)

  const to = frame.to.value
  const span = Math.exp(frame.span.value)
  const height = Math.exp(frame.height.value)
  const top = frame.middle.value + height / 2
  const toX = (time: number) => (time - to + span) / span
  const toY = (price: number) => (top - price) / height

  // 折线坐标以最后一根 K 线为原点，纵向按目标刻度归一，避免极小的价格超出 SVG 的精度。
  const { last } = target
  const origin = Number(last.close)
  const toPoint = (candle: Candle, shift = 0): Point =>
    [candle.time - last.time, (origin - Number(candle.close) - shift) / target.height * 100]
  const drawnSeconds = (chartRanges.find(({ seconds }) => seconds >= span) ?? chartRanges[chartRanges.length - 1]).seconds
  // 两段都画成平滑曲线，接点两侧互相参照，方向连续。
  const body = useMemo(() => {
    const older = candles.slice(0, 1 - tailCount)
    if (isCandle || older.length < 2) return null
    const points = getLineCandles(older, drawnSeconds).map((candle) => toPoint(candle))
    return {
      path: toSmoothPath(points, undefined, toPoint(candles[candles.length - tailCount + 1])),
      before: points.at(-2),
      start: points[0][0],
    }
    // toPoint 只取决于 target，而 target 随 candles 和 seconds 变化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCandle, candles, drawnSeconds, target])
  const tailPoints = candles.slice(-tailCount)
    .map((candle) => toPoint(candle, candle.time === frame.shift.time ? frame.shift.value : 0))
  const tail = toSmoothPath(tailPoints, body?.before)
  // 绘图区上下边在折线坐标中的位置：渐变从上边到下边，填充区域沿曲线向下到下边为止。
  const toLineY = (y: number) => (y - 100 * toY(origin)) * height / target.height
  const [plotTop, plotBottom] = [toLineY(0), toLineY(100)]
  const fill = `${body ? body.path + tail.replace('M', 'L') : tail}L0,${plotBottom}L${body?.start ?? tailPoints[0][0]},${plotBottom}Z`

  // 价格刻度和蜡烛图最新价标签的文字变化时量出最宽的一个，写入 --label-width（见 peak.css 的 --grid-width）。
  const plotRef = useRef<HTMLDivElement>(null)
  const latestLabel = formatLatest(last.close, target.digits)
  const labels = [isCandle, latestLabel, ...frame.yTicks.map(({ label }) => label)].join()
  useLayoutEffect(() => {
    const chart = plotRef.current?.parentElement
    if (!chart) return
    const range = document.createRange()
    let width = 0
    for (const tick of chart.querySelectorAll('.chart-tick, .chart-price-tag')) {
      if (!tick.lastChild) continue
      range.selectNodeContents(tick.lastChild)
      width = Math.max(width, range.getBoundingClientRect().width)
    }
    chart.style.setProperty('--label-width', `${width}px`)
  }, [labels])

  const price = getPriceAt(candles, to, frame.shift)
  const isBelow = price !== null && targetPrice !== null && price < Number(targetPrice)
  const hoverTime = hover === null ? null : to - span + hover * span
  const hoverPrice = hoverTime === null || isCandle ? null : getPriceAt(candles, hoverTime, frame.shift)
  // 蜡烛的中心对准它那段时间的中点。检视时选中图内离指针最近的一根。
  const toCenter = (bar: Candle) => toX(bar.time + barSeconds / 2)
  const selected = hover === null ? undefined : bars.filter((bar) => toCenter(bar) >= 0 && toCenter(bar) <= 1)
    .reduce<Candle | undefined>((best, bar) => (best && Math.abs(toCenter(best) - hover) <= Math.abs(toCenter(bar) - hover) ? best : bar), undefined)
  // 竖线处的价格保留与最新收盘价相同的小数位，蜡烛图为选中那一根的收盘价；1 天的范围跨日，时间带日期。
  // 文字变化时才通知，不随每一帧更新。
  const pointPrice = selected ? selected.close : hoverPrice === null ? null : hoverPrice.toFixed(last.close.split('.')[1]?.length ?? 0)
  const pointTime = isCandle ? selected && formatTime(selected.time, span > 43200)
    : hoverTime !== null && formatTime(Math.round(hoverTime), span > 43200)
  useEffect(() => {
    if (!pointTime) return
    onPoint({ price: pointPrice, time: pointTime })
    return () => onPoint(undefined)
  }, [pointPrice, pointTime, onPoint])
  // 竖线出现或随手指、鼠标移到新的价格和时间时轻触，与按钮相同。最多每 50ms 一次，快速滑动不连成一片；
  // 手指不动时行情前进带来的变化不触发。
  const tapRef = useRef({ hasMoved: false, time: 0 })
  useEffect(() => {
    const tap = tapRef.current
    if (!pointTime || !tap.hasMoved || performance.now() - tap.time < 50) return
    tap.hasMoved = false
    tap.time = performance.now()
    playTap()
  }, [pointPrice, pointTime])
  const lastTick = Math.max(...frame.xTicks.map(({ value }) => value))

  // 目标价虚线和标签与刻度同样逐帧定位，缩放途中移出绘图区时淡出。蜡烛图的最新价横线和标签同样定位。
  const fadeOut = (y: number) => clamp(1 - 10 * Math.max(-y, y - 1))
  const toLevel = (y: number) => ({ opacity: fadeOut(y), transform: `translateY(${y * plotHeight}px)` })
  const targetStyle = targetPrice === null ? undefined : toLevel(toY(Number(targetPrice)))
  const latestY = isCandle ? toY(origin) : null
  const latestTone = Number(last.close) < Number(last.open) ? 'down' : 'up'
  const selectedX = selected && toCenter(selected)
  // 蜡烛按目标画面定位，只在数据更新时重画；动画逐帧只移动和纵向缩放整层，不逐根重新排版。
  const barLayer = useMemo(() => bars.map((bar) => {
    // 影线从最高价到最低价，实体从开盘价到收盘价，纵向都以像素给出。
    const [open, close, high, low] = [bar.open, bar.close, bar.high, bar.low]
      .map((value) => (0.5 - (Number(value) - target.middle) / target.height) * plotHeight)
    // 开盘价等于收盘价时实体仍有 2px 高，以价格为中心。
    const body = Math.max(2, Math.abs(open - close))
    return (
      <span key={bar.time} className={Number(bar.close) < Number(bar.open) ? 'candle down' : 'candle'}
        style={{
          left: `${(bar.time + barSeconds / 2 - target.to + target.span) / target.span * 100}%`, top: high, height: low - high,
          '--body-top': `${(open + close - body) / 2 - high}px`, '--body-height': `${body}px`,
        } as CSSProperties} />
    )
  }), [bars, target, barSeconds])

  function followPointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - box.left) / box.width
    const isInside = x >= 0 && x <= 1
    tapRef.current.hasMoved = isInside
    setHover(isInside ? x : null)
    setPlotWidth(box.width)
  }

  return (
    <>
      {frame.yTicks.map(({ value, label, opacity }) => {
        const y = toY(value)
        // 移出绘图区的刻度随距离淡出，不压住上下的内容。目标价和最新价标签直接盖在刻度上，没盖住的部分照常显示。
        return (
          <span key={`${value} ${label}`} className="chart-y chart-tick"
            style={{ opacity: opacity * fadeOut(y), transform: `translateY(${y * plotHeight}px)` }}>
            <i />
            {label}
          </span>
        )
      })}
      {targetStyle && (
        <>
          <span className="chart-target" style={targetStyle} />
          <span className="chart-tag" style={targetStyle}>{translate('common.target')}</span>
        </>
      )}
      {latestY !== null && (
        <>
          <span className={`chart-latest ${latestTone}`} style={toLevel(latestY)} />
          <span className={`chart-price-tag ${latestTone}`} style={toLevel(latestY)}>{latestLabel}</span>
        </>
      )}
      <div ref={plotRef} className={isBelow ? 'chart-plot below' : 'chart-plot'} onPointerEnter={followPointer} onPointerMove={followPointer}
        onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}>
        {isCandle ? (
          <div className="candles">
            <div className="candle-layer" style={{
              transform: `translate(${(target.to - to) / span * 100}%, ${toY(target.middle + target.height / 2) * plotHeight}px) scaleY(${target.height / height})`,
            }}>{barLayer}</div>
          </div>
        ) : (
        <svg className="chart-line" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
          <g transform={`matrix(${300 / span} 0 0 ${target.height / height} ${300 * toX(last.time)} ${100 * toY(origin)})`}>
            <linearGradient id="chart-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={plotTop} y2={plotBottom}>
              <stop offset="0" />
              <stop offset="1" />
            </linearGradient>
            <path className="chart-fill" d={fill} />
            {body && <path d={body.path} vectorEffect="non-scaling-stroke" />}
            <path d={tail} vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        )}
        {hover !== null && !isCandle && (
          <span className="chart-cross" style={{ left: `${hover * 100}%` }}>
            {hoverPrice !== null && <i style={{ top: `${toY(hoverPrice) * 100}%` }} />}
          </span>
        )}
        {selected && selectedX !== undefined && (
          <>
            <span className="candle-cross" style={{ left: `${selectedX * 100}%` }} />
            <span className="candle-level" style={{ top: `${toY(Number(selected.close)) * 100}%` }} />
            <span className="candle-dot" style={{ left: `${selectedX * 100}%`, top: `${toY(Number(selected.close)) * 100}%` }} />
          </>
        )}
        {price !== null && !isCandle && <span className="chart-dot" style={{ top: `${toY(price) * 100}%` }} />}
      </div>
      {frame.xTicks.map(({ value, label, opacity }) => {
        const x = toX(value)
        // 检视时被选中时间标签（52px 宽）挡住的时间文字隐去。
        const isCovered = selectedX !== undefined && Math.abs(x - selectedX) * plotWidth < 28 + label.length * 3
        return (
          <span key={`${value} ${label}`} className={value === lastTick ? 'chart-time tone-brand' : 'chart-time'}
            style={{ opacity: isCovered ? 0 : opacity * clamp(x * 12), left: `calc(4 * var(--chart-unit) + ${x} * var(--grid-width))` }}>
            {label}
          </span>
        )
      })}
      {selected && selectedX !== undefined && (
        <>
          <span className="chart-time-tag"
            style={{ left: `clamp(0px, calc(4 * var(--chart-unit) + ${selectedX} * var(--grid-width) - 26px), calc(100% - 52px))` }}>
            {formatTick(selected.time, barSeconds)}
          </span>
          {/* 浮层避开选中的蜡烛：蜡烛在右半边时浮层在左上角，否则在右上角。 */}
          <div className={selectedX < 0.5 ? 'chart-tooltip right' : 'chart-tooltip'}>
            <b>{formatCandleTime(selected.time, barSeconds)}</b>
            <dl>
              {([[translate('chart.open'), selected.open], [translate('chart.close'), selected.close], [translate('chart.high'), selected.high], [translate('chart.low'), selected.low]] as const).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{formatUsd(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
    </>
  )
}

/**
 * 可下单阶段的走势图：横轴为最近 range.seconds 秒。趋势图用平滑曲线连接每根 K 线的收盘价，当前价低于目标价时折线和下方渐变为红色；
 * range 带 barSeconds 时为蜡烛图，每根 barSeconds 秒，横轴 30 根，涨绿跌红，并画出最新价横线和标签。有 targetPrice 时画出目标价虚线和标签。
 * 指针或手指在图上时通过 onPoint 给出竖线处（蜡烛图为选中那一根收盘时）的价格和时间，离开后为 undefined；
 * 蜡烛图另在浮层中显示这一根的开盘、收盘、最高、最低价。没有数据或 range 为 null 时保留网格和坐标位置，isLoading 时为骨骼条。
 */
export function RoundChart({ candles, range, isLoading, ...props }: Omit<LiveChartProps, 'range'> & { range: ChartRange | null; isLoading?: boolean }) {
  return (
    <div className={range?.barSeconds ? 'chart live candles' : 'chart live'} role="img" aria-label={translate('chart.label')}>
      {/* 换图表类型或蜡烛周期时换新的画面，直接到位：两种画面的右端和时长不同，从旧画面过渡时线会先脱开圆点再追上来。 */}
      {candles.length && range ? <LiveChart key={range.barSeconds} candles={candles} range={range} {...props} /> : (
        <>
          {[0, 1, 2, 3, 4].map((line) => (
            <span key={line} className="chart-y">
              <i />
              {isLoading ? <Skeleton>$0.00</Skeleton> : '--'}
            </span>
          ))}
          {isLoading && <span className="skeleton chart-skeleton" />}
          <span className="chart-x">
            {[0, 1, 2, 3, 4, 5].map((label) => <span key={label}>{isLoading ? <Skeleton>00:00</Skeleton> : '--:--'}</span>)}
          </span>
        </>
      )}
    </div>
  )
}
