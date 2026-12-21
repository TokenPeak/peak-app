import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import type { Candle } from '../api/marketApi.ts'
import { getPriceAt, isSettled, makeFrame, stepFrame } from '../chartMotion.ts'
import { chartRanges, getChartTarget, getLineCandles, toSmoothPath } from '../market.ts'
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
    let request = requestAnimationFrame(function draw(now) {
      const seconds = drawnAt.current === null ? 0 : (now - drawnAt.current) / 1000
      const next = isReduced ? makeFrame(target, true) : stepFrame(latest.current, target, seconds)
      const isDone = isSettled(next, target)
      latest.current = next
      drawnAt.current = isDone ? null : now
      // 在本帧内提交，避免 React 把更新推迟到下一帧造成抖动。
      flushSync(() => setFrame(next))
      if (!isDone) request = requestAnimationFrame(draw)
    })
    return () => cancelAnimationFrame(request)
  }, [target])

  return frame
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

function LiveChart({ candles, seconds }: { candles: Candle[]; seconds: number }) {
  const target = useMemo(() => getChartTarget(candles, seconds), [candles, seconds])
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
    return { path: toSmoothPath(points, undefined, toPoint(candles[candles.length - tailCount + 1])), before: points.at(-2) }
    // toPoint 只取决于 target，而 target 随 candles 和 seconds 变化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, drawnSeconds, target])
  const tail = toSmoothPath(candles.slice(-tailCount)
    .map((candle) => toPoint(candle, candle.time === frame.shift.time ? frame.shift.value : 0)), body?.before)

  const price = getPriceAt(candles, to, frame.shift)
  const hoverPrice = hover === null ? null : getPriceAt(candles, to - span + hover * span, frame.shift)
  const lastTick = Math.max(...frame.xTicks.map(({ value }) => value))

  function followPointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - box.left) / box.width
    setHover(x >= 0 && x <= 1 ? x : null)
  }

  return (
    <>
      {frame.yTicks.map(({ value, label, opacity }) => {
        const y = toY(value)
        // 移出绘图区的刻度随距离淡出，不压住上下的内容。
        return (
          <span key={`${value} ${label}`} className="chart-y chart-tick"
            style={{ opacity: opacity * clamp(1 - 10 * Math.max(-y, y - 1)), transform: `translateY(${y * 145.2}px)` }}>
            <i />
            {label}
          </span>
        )
      })}
      <div className="chart-plot" onPointerEnter={followPointer} onPointerMove={followPointer}
        onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}>
        <svg className="chart-line" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
          <g transform={`matrix(${300 / span} 0 0 ${target.height / height} ${300 * toX(last.time)} ${100 * toY(origin)})`}>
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
            style={{ opacity: opacity * clamp(x * 12), left: `calc(${4 + 291 * x} * var(--chart-unit))` }}>
            {label}
          </span>
        )
      })}
    </>
  )
}

/** 可下单阶段的走势图：横轴为最近 seconds 秒，用平滑曲线连接每根 K 线的收盘价；没有数据或 seconds 为 null 时保留网格和坐标位置。 */
export function RoundChart({ candles, seconds }: { candles: Candle[]; seconds: number | null }) {
  return (
    <div className="chart live" role="img" aria-label="本轮价格走势示意图">
      {candles.length && seconds ? <LiveChart candles={candles} seconds={seconds} /> : (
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
