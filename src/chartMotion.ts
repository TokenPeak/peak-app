import type { Candle } from './api/marketApi.ts'
import { formatTick, getCurveY } from './market.ts'
import type { ChartTarget, Point, Tick } from './market.ts'

// 走势图动画的纯函数。动画只改变观看的窗口：右端沿真实曲线匀速前进，坐标范围平滑过渡，停下后与接口数据完全一致。

type Motion = { value: number; speed: number }
type FadingTick = Tick & { opacity: number }

export type Frame = {
  /** 窗口右端的时间。 */
  to: Motion
  /** 最后一根 K 线出现后经过的秒数。 */
  elapsed: number
  /** 窗口长度取对数，缩放速度均匀且不会变成负数。 */
  span: Motion
  /** 纵轴上下边的价格，各自移动。 */
  top: Motion
  bottom: Motion
  last: Candle
  /** 同一秒的收盘价被修正时，该点从旧位置移到新位置的剩余距离。 */
  shift: Motion & { time: number }
  xTicks: FadingTick[]
  yTicks: FadingTick[]
}

// 右端每秒前进 1 秒，比最后一根 K 线慢 lagSeconds 秒：数据每秒到达时一直匀速前进，晚到不足 lagSeconds 也不停；
// 中断更久才减速停在最后一根上，不画出没有数据的时间。
// 新一根到达时，它改变的是右端之外的那段曲线（右端还要落后弹簧的 2 / scrollRate 秒），画面上不会看到线变形。
const lagSeconds = 1
const scrollRate = 2
const zoomRate = 8
/** 纵轴的一边向内收（刻度变细）时放慢，向外扩时仍用 zoomRate：价格及时留在图内，刻度不来回跳。 */
const magnifyRate = 1.5
const fadeSeconds = 0.2

const rest = (value: number): Motion => ({ value, speed: 0 })

/** 临界阻尼弹簧的精确解：位置和速度都连续，目标中途改变也不会顿挫，结果与帧率无关。 */
export function ease({ value, speed }: Motion, target: number, rate: number, seconds: number, precision: number): Motion {
  const gap = value - target
  const push = (speed + rate * gap) * seconds
  const decay = Math.exp(-rate * seconds)
  const next = { value: target + (gap + push) * decay, speed: (speed - rate * push) * decay }
  return Math.abs(next.value - target) < precision && Math.abs(next.speed) < precision * rate ? rest(target) : next
}

function getTimeTicks(to: number, span: number, step: number): Tick[] {
  const ticks: Tick[] = []
  // 从长区间缩小时，窗口够窄之后再显示新刻度，避免文字挤在一起。
  if (span / step > 8) return ticks
  for (let value = Math.ceil((to - span) / step) * step; value <= to; value += step) {
    ticks.push({ value, label: formatTick(value, step) })
  }
  return ticks
}

function fadeTicks(shown: FadingTick[], wanted: Tick[], seconds: number): FadingTick[] {
  const isSame = (a: Tick) => (b: Tick) => a.value === b.value && a.label === b.label
  const amount = seconds / fadeSeconds
  return [
    ...shown.map((tick) => ({
      ...tick, opacity: Math.min(1, tick.opacity + (wanted.some(isSame(tick)) ? amount : -amount)),
    })).filter(({ opacity }) => opacity > 0),
    ...wanted.filter((tick) => !shown.some(isSame(tick))).map((tick) => ({ ...tick, opacity: Math.min(1, amount) })),
  ]
}

/**
 * 目标以 velocity 匀速移动、本步结束时到达 target 时的同一个弹簧：在跟着目标走的坐标系里目标静止，用 ease 的精确解，
 * 结果同样与帧率无关。匀速跟随时稳定落后 2 * velocity / rate。
 */
function follow({ value, speed }: Motion, target: number, velocity: number, rate: number, seconds: number): Motion {
  const behind = 2 * velocity / rate
  const next = ease({ value: value - (target - velocity * seconds) + behind, speed: speed - velocity }, 0, rate, seconds, 0)
  return { value: next.value + target - behind, speed: next.speed + velocity }
}

const getEdges = ({ middle, height }: ChartTarget) => ({ top: middle + height / 2, bottom: middle - height / 2 })

/** 静止的画面，用于首次显示和减少动态效果。首次显示从右端的起点开始，减少动态效果时直接显示到最后一根。 */
export function makeFrame(target: ChartTarget, isStill = false): Frame {
  const { to, span, tickSeconds, yTicks, last } = target
  const { top, bottom } = getEdges(target)
  return {
    to: rest(isStill ? to : to - lagSeconds), elapsed: 0, span: rest(Math.log(span)), top: rest(top), bottom: rest(bottom),
    last, shift: { time: last.time, ...rest(0) },
    xTicks: fadeTicks([], getTimeTicks(to, span, tickSeconds), fadeSeconds),
    yTicks: fadeTicks([], yTicks, fadeSeconds),
  }
}

export function stepFrame(frame: Frame, target: ChartTarget, seconds: number): Frame {
  let { shift } = frame
  if (frame.last !== target.last) {
    const { time, close } = frame.last
    const moved = Number(close) - Number(target.candles.findLast((candle) => candle.time === time)?.close ?? close)
    if (moved) shift = { time, value: moved + (shift.time === time ? shift.value : 0), speed: 0 }
  }
  const before = frame.last.time === target.last.time ? frame.elapsed : 0
  const elapsed = before + seconds
  // 本步中右端的目标还在匀速前进的时间，之后目标停在最后一根上。
  const moving = Math.min(seconds, Math.max(0, lagSeconds - before))
  let to = frame.to
  // 中断超过一个窗口时没有可以滚动的连续走势，直接到右端此刻的位置。
  if (target.to - to.value > target.span) to = rest(target.to - lagSeconds + Math.min(elapsed, lagSeconds))
  else {
    if (moving > 0) to = follow(to, target.to - lagSeconds + before + moving, 1, scrollRate, moving)
    if (seconds > moving) to = ease(to, target.to, scrollRate, seconds - moving, target.span * 1e-4)
  }
  const span = ease(frame.span, Math.log(target.span), zoomRate, seconds, 1e-4)
  const { top, bottom } = getEdges(target)
  // 切换时间范围时横纵一起缩放。
  const inwardRate = frame.span.value === Math.log(target.span) ? magnifyRate : zoomRate
  return {
    to, elapsed, span,
    top: ease(frame.top, top, top < frame.top.value ? inwardRate : zoomRate, seconds, target.height * 1e-4),
    bottom: ease(frame.bottom, bottom, bottom > frame.bottom.value ? inwardRate : zoomRate, seconds, target.height * 1e-4),
    last: target.last,
    shift: { time: shift.time, ...ease(shift, 0, zoomRate, seconds, target.height * 1e-4) },
    xTicks: fadeTicks(frame.xTicks, getTimeTicks(to.value, Math.exp(span.value), target.tickSeconds), seconds),
    yTicks: fadeTicks(frame.yTicks, target.yTicks, seconds),
  }
}

export function isSettled({ to, span, top, bottom, shift, xTicks, yTicks }: Frame, target: ChartTarget) {
  const edges = getEdges(target)
  return to.value === target.to && span.value === Math.log(target.span) && top.value === edges.top && bottom.value === edges.bottom && shift.value === 0
    && [...xTicks, ...yTicks].every(({ opacity }) => opacity === 1) && yTicks.length === target.yTicks.length
}

/** 曲线在某一时刻的高度，与 toSmoothPath 画出的线一致；早于第一根 K 线时没有线，返回 null。 */
export function getPriceAt(candles: Candle[], time: number, shift: Frame['shift']): number | null {
  const toPoint = (candle: Candle): Point => [candle.time, Number(candle.close) + (candle.time === shift.time ? shift.value : 0)]
  let low = 0
  let high = candles.length - 1
  if (high < 0 || time < candles[0].time) return null
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (candles[middle].time <= time) low = middle
    else high = middle - 1
  }
  return getCurveY(candles.slice(Math.max(0, low - 1), low + 3).map(toPoint), time)
}
