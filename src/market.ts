import type { Candle, CandleWindow } from './api/marketApi.ts'

// 行情展示用的纯函数。价格文字始终来自服务端字符串；浮点数只用于图形坐标和涨跌幅取整，不参与金额或结算。

export type Trend = 'up' | 'down' | 'flat' | 'unknown'

/** 接口单次最多返回 3600 根秒级 K 线，因此最长 1 小时；没有更粗的周期可用。 */
export const candleRanges = [
  { label: '1分钟', seconds: 60 },
  { label: '5分钟', seconds: 300 },
  { label: '15分钟', seconds: 900 },
  { label: '1小时', seconds: 3600 },
] as const

/** 图上的柱数。各时间范围都能整除，每柱分别为 1、5、15、60 秒。 */
export const barCount = 60

export function getTrend(change: string | null): Trend {
  if (change === null) return 'unknown'
  if (!/[1-9]/.test(change)) return 'flat'
  return change.startsWith('-') ? 'down' : 'up'
}

/** 整数部分加千位分隔，小数位原样保留。 */
export function formatPrice(value: string | null | undefined) {
  if (value == null) return '--'
  const [whole, fraction] = value.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

export function formatChange(value: string | null) {
  return getTrend(value) === 'up' ? `+${formatPrice(value)}` : formatPrice(value)
}

/** 涨跌幅的绝对值，方向由箭头和颜色表示。 */
export function formatPercent(value: string | null | undefined) {
  return value == null ? '--' : `${Math.abs(Number(value)).toFixed(2)}%`
}

export function formatTime(seconds: number, hasDate = false) {
  return new Intl.DateTimeFormat('zh-CN', {
    ...(hasDate && { month: '2-digit', day: '2-digit' }),
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(seconds * 1000)
}

/** 以最新 K 线为终点，不依赖设备时钟。 */
export function getCandleWindow(updatedAt: number, seconds: number): CandleWindow {
  return { from: updatedAt - seconds + 1, to: updatedAt }
}

export type Bar = { index: number; open: number; close: number; high: number; low: number }

/** 把秒级 K 线合并为固定数量的柱。没有成交的时段留空，不补值。 */
export function toBars(candles: Candle[], { from, to }: CandleWindow): Bar[] {
  const secondsPerBar = (to - from + 1) / barCount
  const bars: Bar[] = []
  for (const candle of candles) {
    const index = Math.floor((candle.time - from) / secondsPerBar)
    const [open, close, high, low] = [candle.open, candle.close, candle.high, candle.low].map(Number)
    const last = bars.at(-1)
    if (last?.index === index) {
      last.close = close
      last.high = Math.max(last.high, high)
      last.low = Math.min(last.low, low)
    } else {
      bars.push({ index, open, close, high, low })
    }
  }
  return bars
}

/** 区间最高价和最低价，返回服务端原始字符串。 */
export function getExtremes(candles: Candle[]) {
  let [{ high, low }] = candles
  for (const candle of candles) {
    if (Number(candle.high) > Number(high)) high = candle.high
    if (Number(candle.low) < Number(low)) low = candle.low
  }
  return { high, low }
}

/** 带 $ 的价格，与原设计一致；报价币种为 USDT。 */
export function formatUsd(value: string | null | undefined) {
  return value == null ? '--' : `$${formatPrice(value)}`
}

/** 带符号的涨跌额，例如 +$4.80。 */
export function formatDelta(value: string | null | undefined) {
  if (value == null) return '--'
  const sign = { up: '+', down: '-', flat: '', unknown: '' }[getTrend(value)]
  return `${sign}$${formatPrice(value.replace('-', ''))}`
}

/** 本轮走势可选的展示窗口；tickSeconds 为横轴时间刻度的间隔。 */
export const chartRanges = [
  { label: '1分钟', seconds: 60, tickSeconds: 15 },
  { label: '5分钟', seconds: 300, tickSeconds: 60 },
  { label: '15分钟', seconds: 900, tickSeconds: 180 },
  { label: '1小时', seconds: 3600, tickSeconds: 600 },
  { label: '4小时', seconds: 14_400, tickSeconds: 3600 },
  { label: '1天', seconds: 86_400, tickSeconds: 14_400 },
] as const

/** 纵轴 4 格，间隔取 1、2、5 的十进倍数，使刻度文字与网格线位置一致。 */
function getAxis(low: number, high: number) {
  for (let power = Math.floor(Math.log10((high - low) / 4 || high / 10_000 || 1)); ; power++) {
    for (const factor of [1, 2, 5]) {
      const step = factor * 10 ** power
      const bottom = Math.floor(low / step) * step
      if (bottom + 4 * step >= high) return { step, top: bottom + 4 * step, digits: Math.max(0, -power) }
    }
  }
}

const minuteFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** 横轴时间：刻度间隔不足 1 分钟时带秒。 */
export function formatTick(time: number, tickSeconds: number) {
  return tickSeconds < 60 ? formatTime(time) : minuteFormat.format(time * 1000)
}

export type Tick = { label: string; value: number }

/** 走势图停下时的画面：窗口以最后一根 K 线为终点，纵轴按窗口内的收盘价计算。 */
export type ChartTarget = {
  candles: Candle[]
  last: Candle
  to: number
  span: number
  middle: number
  height: number
  tickSeconds: number
  yTicks: Tick[]
}

/** candles 不能为空。 */
export function getChartTarget(candles: Candle[], seconds: number): ChartTarget {
  const last = candles[candles.length - 1]
  const { from, to } = getCandleWindow(last.time, seconds)
  let [low, high] = [Infinity, -Infinity]
  for (let index = candles.length - 1; index >= 0 && candles[index].time >= from; index--) {
    const close = Number(candles[index].close)
    low = Math.min(low, close)
    high = Math.max(high, close)
  }
  const { step, top, digits } = getAxis(low, high)
  return {
    candles, last, to, span: to - from, middle: top - 2 * step, height: 4 * step,
    tickSeconds: chartRanges.find((range) => range.seconds >= seconds)?.tickSeconds ?? seconds,
    yTicks: [0, 1, 2, 3, 4].map((line) => {
      const value = Number(Math.abs(top - line * step).toFixed(digits))
      return { value, label: formatUsd(value.toFixed(digits)) }
    }),
  }
}

/**
 * 展示 seconds 长的窗口时要画的 K 线。不超过 1 小时逐根绘制；更长时每段只留首、尾、最高、最低收盘价的真实数据点，外形不变。
 * 时间段按绝对时间划分，走势滚动时取点不变。candles 不能为空。
 */
export function getLineCandles(candles: Candle[], seconds: number): Candle[] {
  // 动画中右端会落后于最后一根 K 线，最多落后一个窗口，因此保留两个窗口。
  const start = candles.findLastIndex(({ time }) => time < candles[candles.length - 1].time - 2 * seconds)
  const visible = candles.slice(Math.max(0, start))
  const slotSeconds = seconds / 720
  if (slotSeconds <= 5) return visible

  const kept: Candle[] = []
  for (let first = 0; first < visible.length;) {
    const slot = Math.floor(visible[first].time / slotSeconds)
    let [end, low, high] = [first, first, first]
    while (end + 1 < visible.length && Math.floor(visible[end + 1].time / slotSeconds) === slot) {
      end++
      if (Number(visible[end].close) < Number(visible[low].close)) low = end
      if (Number(visible[end].close) > Number(visible[high].close)) high = end
    }
    kept.push(...[...new Set([first, low, high, end])].sort((a, b) => a - b).map((index) => visible[index]))
    first = end + 1
  }
  return kept
}
