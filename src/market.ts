import type { Candle, CandleWindow } from './marketApi.ts'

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
export function formatPrice(value: string | null) {
  if (value === null) return '未知'
  const [whole, fraction] = value.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

export function formatChange(value: string | null) {
  return getTrend(value) === 'up' ? `+${formatPrice(value)}` : formatPrice(value)
}

/** 涨跌幅的绝对值，方向由箭头和颜色表示。 */
export function formatPercent(value: string | null) {
  return value === null ? '未知' : `${Math.abs(Number(value)).toFixed(2)}%`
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
