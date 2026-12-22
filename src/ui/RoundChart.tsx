import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import type { Candle } from '../api/marketApi.ts'
import { getPriceAt, isSettled, makeFrame, stepFrame } from '../chartMotion.ts'
import { chartRanges, formatTime, formatUsd, getChartTarget, getLineCandles, toSmoothPath } from '../market.ts'
import { playTap } from '../telegram.ts'
import type { ChartTarget, Point } from '../market.ts'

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
export type ChartPoint = { price: string; time: string }

type LiveChartProps = {
  candles: Candle[]
  seconds: number
  targetPrice: string | null
  onPoint: (point: ChartPoint | undefined) => void
}

function LiveChart({ candles, seconds, targetPrice, onPoint }: LiveChartProps) {
  // 纵轴包含目标价，目标价线总在图内。
  const target = useMemo(() => getChartTarget(candles, seconds, targetPrice === null ? undefined : Number(targetPrice)),
    [candles, seconds, targetPrice])
  const frame = useChartFrame(target)
  /** 指针在绘图区内的横向位置，0 到 1。 */
  const [hover, setHover] = useState<number | null>(null)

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
  const drawnSeconds = (chartRanges.find((range) => range.seconds >= span) ?? chartRanges[chartRanges.length - 1]).seconds
  // 两段都画成平滑曲线，接点两侧互相参照，方向连续。
  const body = useMemo(() => {
    const older = candles.slice(0, 1 - tailCount)
    if (older.length < 2) return null
    const points = getLineCandles(older, drawnSeconds).map((candle) => toPoint(candle))
    return {
      path: toSmoothPath(points, undefined, toPoint(candles[candles.length - tailCount + 1])),
      before: points.at(-2),
      start: points[0][0],
    }
    // toPoint 只取决于 target，而 target 随 candles 和 seconds 变化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, drawnSeconds, target])
  const tailPoints = candles.slice(-tailCount)
    .map((candle) => toPoint(candle, candle.time === frame.shift.time ? frame.shift.value : 0))
  const tail = toSmoothPath(tailPoints, body?.before)
  // 绘图区上下边在折线坐标中的位置：渐变从上边到下边，填充区域沿曲线向下到下边为止。
  const toLineY = (y: number) => (y - 100 * toY(origin)) * height / target.height
  const [plotTop, plotBottom] = [toLineY(0), toLineY(100)]
  const fill = `${body ? body.path + tail.replace('M', 'L') : tail}L0,${plotBottom}L${body?.start ?? tailPoints[0][0]},${plotBottom}Z`

  // 价格刻度文字变化时量出最宽的一个，写入 --label-width（见 peak.css 的 --grid-width）。
  const plotRef = useRef<HTMLDivElement>(null)
  const labels = frame.yTicks.map(({ label }) => label).join()
  useLayoutEffect(() => {
    const chart = plotRef.current?.parentElement
    if (!chart) return
    const range = document.createRange()
    let width = 0
    for (const tick of chart.querySelectorAll('.chart-tick')) {
      if (!tick.lastChild) continue
      range.selectNodeContents(tick.lastChild)
      width = Math.max(width, range.getBoundingClientRect().width)
    }
    chart.style.setProperty('--label-width', `${width}px`)
  }, [labels])

  const price = getPriceAt(candles, to, frame.shift)
  const isBelow = price !== null && targetPrice !== null && price < Number(targetPrice)
  const hoverTime = hover === null ? null : to - span + hover * span
  const hoverPrice = hoverTime === null ? null : getPriceAt(candles, hoverTime, frame.shift)
  // 竖线处的价格保留与最新收盘价相同的小数位；1 天的范围跨日，时间带日期。文字变化时才通知，不随每一帧更新。
  const pointPrice = hoverPrice === null ? '--' : formatUsd(hoverPrice.toFixed(last.close.split('.')[1]?.length ?? 0))
  const pointTime = hoverTime === null ? null : formatTime(Math.round(hoverTime), span > 43200)
  useEffect(() => {
    if (pointTime === null) return
    onPoint({ price: pointPrice, time: pointTime })
    return () => onPoint(undefined)
  }, [pointPrice, pointTime, onPoint])
  // 竖线出现或随手指、鼠标移到新的价格和时间时轻触，与按钮相同。最多每 50ms 一次，快速滑动不连成一片；
  // 手指不动时行情前进带来的变化不触发。
  const tapRef = useRef({ hasMoved: false, time: 0 })
  useEffect(() => {
    const tap = tapRef.current
    if (pointTime === null || !tap.hasMoved || performance.now() - tap.time < 50) return
    tap.hasMoved = false
    tap.time = performance.now()
    playTap()
  }, [pointPrice, pointTime])
  const lastTick = Math.max(...frame.xTicks.map(({ value }) => value))

  // 目标价虚线和标签与刻度同样逐帧定位，缩放途中移出绘图区时淡出。
  const targetY = targetPrice === null ? null : toY(Number(targetPrice))
  const targetOpacity = targetY === null ? 0 : clamp(1 - 10 * Math.max(-targetY, targetY - 1))
  const targetStyle = targetY === null ? undefined : { opacity: targetOpacity, transform: `translateY(${targetY * 145.2}px)` }

  function followPointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - box.left) / box.width
    const isInside = x >= 0 && x <= 1
    tapRef.current.hasMoved = isInside
    setHover(isInside ? x : null)
  }

  return (
    <>
      {frame.yTicks.map(({ value, label, opacity }) => {
        const y = toY(value)
        // 移出绘图区的刻度随距离淡出，不压住上下的内容。24px 高的目标价标签碰到 16px 高的价格文字（中心相距约 20px）时文字隐去，网格线保留。
        const covered = targetY === null ? 0 : targetOpacity * (1 - clamp((Math.abs(y - targetY) * 145.2 - 18) / 4))
        return (
          <span key={`${value} ${label}`} className="chart-y chart-tick"
            style={{ opacity: opacity * clamp(1 - 10 * Math.max(-y, y - 1)), transform: `translateY(${y * 145.2}px)`, '--label-opacity': 1 - covered } as CSSProperties}>
            <i />
            {label}
          </span>
        )
      })}
      {targetStyle && (
        <>
          <span className="chart-target" style={targetStyle} />
          <span className="chart-tag" style={targetStyle}>目标价</span>
        </>
      )}
      <div ref={plotRef} className={isBelow ? 'chart-plot below' : 'chart-plot'} onPointerEnter={followPointer} onPointerMove={followPointer}
        onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}>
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
        {hover !== null && (
          <span className="chart-cross" style={{ left: `${hover * 100}%` }}>
            {hoverPrice !== null && <i style={{ top: `${toY(hoverPrice) * 100}%` }} />}
          </span>
        )}
        {price !== null && <span className="chart-dot" style={{ top: `${toY(price) * 100}%` }} />}
      </div>
      {frame.xTicks.map(({ value, label, opacity }) => {
        const x = toX(value)
        return (
          <span key={`${value} ${label}`} className={value === lastTick ? 'chart-time tone-brand' : 'chart-time'}
            style={{ opacity: opacity * clamp(x * 12), left: `calc(4 * var(--chart-unit) + ${x} * var(--grid-width))` }}>
            {label}
          </span>
        )
      })}
    </>
  )
}

/**
 * 可下单阶段的走势图：横轴为最近 seconds 秒，用平滑曲线连接每根 K 线的收盘价；有 targetPrice 时画出目标价虚线和标签，
 * 当前价低于它时折线和下方渐变为红色。
 * 指针或手指在图上时通过 onPoint 给出竖线处的价格和时间，离开后为 undefined。没有数据或 seconds 为 null 时保留网格和坐标位置。
 */
export function RoundChart({ candles, seconds, ...props }: Omit<LiveChartProps, 'seconds'> & { seconds: number | null }) {
  return (
    <div className="chart live" role="img" aria-label="本轮价格走势示意图">
      {candles.length && seconds ? <LiveChart candles={candles} seconds={seconds} {...props} /> : (
        <>
          {[0, 1, 2, 3, 4].map((line) => (
            <span key={line} className="chart-y">
              <i />
              --
            </span>
          ))}
          <span className="chart-x">
            {[0, 1, 2, 3, 4, 5].map((label) => <span key={label}>--:--</span>)}
          </span>
        </>
      )}
    </div>
  )
}
