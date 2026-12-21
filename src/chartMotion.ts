import type { Candle } from './api/marketApi.ts'
import { formatTick } from './market.ts'
import type { ChartTarget, Tick } from './market.ts'

// 走势图动画的纯函数。动画只改变观看的窗口：右端沿真实折线移动到最后一根 K 线，坐标范围平滑过渡，停下后与接口数据完全一致。

type Motion = { value: number; speed: number }
type FadingTick = Tick & { opacity: number }

export type Frame = {
  /** 窗口右端的时间。 */
  to: Motion
  /** 窗口长度和纵轴高度取对数，缩放速度均匀且不会变成负数。 */
  span: Motion
  height: Motion
  middle: Motion
  last: Candle
  /** 同一秒的收盘价被修正时，该点从旧位置移到新位置的剩余距离。 */
  shift: Motion & { time: number }
  xTicks: FadingTick[]
  yTicks: FadingTick[]
}

// 每秒一次的滚动用较慢的速度首尾相接，切换区间和纵轴刻度用较快的速度。
const scrollRate = 4
const zoomRate = 8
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

/** 静止的画面，用于首次显示和减少动态效果。 */
export function makeFrame(target: ChartTarget): Frame {
  const { to, span, height, middle, tickSeconds, yTicks, last } = target
  return {
    to: rest(to), span: rest(Math.log(span)), height: rest(Math.log(height)), middle: rest(middle),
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
  // 中断超过一个窗口时没有可以滚动的连续走势，直接到最新位置。
  const isCutOff = target.to - frame.to.value > target.span
  const to = isCutOff ? rest(target.to) : ease(frame.to, target.to, scrollRate, seconds, target.span * 1e-4)
  const span = ease(frame.span, Math.log(target.span), zoomRate, seconds, 1e-4)
  return {
    to, span,
    height: ease(frame.height, Math.log(target.height), zoomRate, seconds, 1e-4),
    middle: ease(frame.middle, target.middle, zoomRate, seconds, target.height * 1e-4),
    last: target.last,
    shift: { time: shift.time, ...ease(shift, 0, zoomRate, seconds, target.height * 1e-4) },
    xTicks: fadeTicks(frame.xTicks, getTimeTicks(to.value, Math.exp(span.value), target.tickSeconds), seconds),
    yTicks: fadeTicks(frame.yTicks, target.yTicks, seconds),
  }
}

export function isSettled({ to, span, height, middle, shift, xTicks, yTicks }: Frame, target: ChartTarget) {
  return to.value === target.to && span.value === Math.log(target.span) && height.value === Math.log(target.height)
    && middle.value === target.middle && shift.value === 0
    && [...xTicks, ...yTicks].every(({ opacity }) => opacity === 1) && yTicks.length === target.yTicks.length
}

/** 折线在某一时刻的高度；早于第一根 K 线时没有线，返回 null。 */
export function getPriceAt(candles: Candle[], time: number, shift: Frame['shift']): number | null {
  const toPrice = (candle: Candle) => Number(candle.close) + (candle.time === shift.time ? shift.value : 0)
  let low = 0
  let high = candles.length - 1
  if (high < 0 || time < candles[0].time) return null
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (candles[middle].time <= time) low = middle
    else high = middle - 1
  }
  const [before, after] = [candles[low], candles[low + 1]]
  if (!after) return toPrice(before)
  return toPrice(before) + (toPrice(after) - toPrice(before)) * (time - before.time) / (after.time - before.time)
}
