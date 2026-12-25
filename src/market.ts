import type { Activity, Candle, CandleWindow, MarketPair, Trades } from './api/marketApi.ts'
import type { WalletBalances } from './api/walletApi.ts'
import { formatCents } from './amount.ts'
import { currentCurrency } from './currency.ts'
import { currentLanguage } from './language.ts'
import type { TextKey } from './language.ts'

// 行情展示用的函数。价格文字来自服务端的美元价字符串，按所选货币的汇率用 bigint 换算；
// 浮点数只用于图形坐标、汇率和涨跌幅取整，不参与金额或结算。

export type Trend = 'up' | 'down' | 'flat' | 'unknown'

/** 接口单次最多返回 3600 根秒级 K 线，因此最长 1 小时；没有更粗的周期可用。 */
export const candleRanges: readonly { label: TextKey; seconds: number }[] = [
  { label: 'range.1m', seconds: 60 },
  { label: 'range.5m', seconds: 300 },
  { label: 'range.15m', seconds: 900 },
  { label: 'range.1h', seconds: 3600 },
]

/** 图上的柱数。各时间范围都能整除，每柱分别为 1、5、15、60 秒。 */
export const barCount = 60

/** 涨跌方向对应的文字色（tone-up、tone-down、tone-muted）。 */
export const trendTone: Record<Trend, 'up' | 'down' | 'muted'> = { up: 'up', down: 'down', flat: 'muted', unknown: 'muted' }

export function getTrend(change: string | null): Trend {
  if (change === null) return 'unknown'
  if (!/[1-9]/.test(change)) return 'flat'
  return change.startsWith('-') ? 'down' : 'up'
}

/** 相同时间的一秒以 fresh 为准，其余保留，因此重复或迟到的数据不会让走势倒退。两个参数都按时间升序。 */
export function mergeSeconds<T extends { time: number }>(old: T[], fresh: T[]) {
  if (!fresh.length) return old
  const start = old.findLastIndex(({ time }) => time < fresh[0].time) + 1
  const byTime = new Map([...old.slice(start), ...fresh].map((second) => [second.time, second]))
  return [...old.slice(0, start), ...[...byTime.values()].sort((a, b) => a.time - b.time)]
}

/** 从 from 这一秒起的成交合计。 */
export function sumTrades(list: Trades[], from: number): Activity {
  const total = { trades: 0, turnover: 0 }
  for (const { time, trades, turnover } of list) {
    if (time < from) continue
    total.trades += trades
    total.turnover += turnover
  }
  return total
}

/**
 * 币种列表的顺序（项目负责人 2026-12-25 的决定）：最近的成交笔数、成交额、24 小时涨跌幅依次比较，都从大到小。
 * 没有涨跌幅的排在最后，完全相同时保持接口的顺序。
 */
export function sortPairs(pairs: readonly MarketPair[], activity: ReadonlyMap<string, Activity>) {
  const getRank = ({ code, changePercent }: MarketPair) => {
    const { trades, turnover } = activity.get(code) ?? { trades: 0, turnover: 0 }
    return [trades, turnover, changePercent === null ? -Infinity : Number(changePercent)]
  }
  return pairs.map((pair) => ({ pair, rank: getRank(pair) })).sort((left, right) => {
    const index = left.rank.findIndex((value, position) => value !== right.rank[position])
    return index < 0 ? 0 : right.rank[index] > left.rank[index] ? 1 : -1
  }).map(({ pair }) => pair)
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

/** 蜡烛图浮层中一根蜡烛的开始时间，例如“12月22日 12:22”或“Dec 22, 12:22”；每根不足 1 分钟时带秒。 */
export function formatCandleTime(time: number, seconds: number) {
  return new Intl.DateTimeFormat(currentLanguage(), {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(seconds < 60 && { second: '2-digit' }), hourCycle: 'h23',
  }).format(time * 1000)
}

/** 没有成交时价格不变：time 这一刻沿用上一根的收盘价。 */
function holdCandle({ close }: Candle, time: number): Candle {
  return { time, open: close, high: close, low: close, close }
}

/**
 * 空档多长才补点，也是价格从旧值走到新值的时长。与动画中画面落后数据的 2 秒相同（chartMotion.ts）：
 * 新成交到达时只改变还没有显示出来的那一段，已经画出的横线不会变形。
 */
const holdSeconds = 2

/**
 * 趋势图要连接的点：没有成交的空档保持上一次成交价，直到下一笔成交前 holdSeconds 秒，最后一笔延续到 now。
 * 直接用斜线连接相隔几分钟的两笔成交，会画出并不存在的缓慢涨跌。补的点只用于画图，不写回 K 线数据。
 */
export function holdPrices(candles: Candle[], now: number): Candle[] {
  const points: Candle[] = []
  let last: Candle | undefined
  for (const candle of candles) {
    if (last && candle.time - last.time > holdSeconds) points.push(holdCandle(last, candle.time - holdSeconds))
    points.push(candle)
    last = candle
  }
  if (last && last.time < now) points.push(holdCandle(last, now))
  return points
}

/**
 * 把秒级 K 线合并为每 seconds 秒一根（开始时间为 seconds 的整数倍，time 为开始时间），从包含 from 的那一根到包含 now 的那一根。
 * 价格仍是服务端的字符串；没有成交的时段与交易所一样画成上一根收盘价的一条横线，之前没有成交过则没有对应的一根。
 */
export function groupCandles(candles: Candle[], seconds: number, from: number, now: number): Candle[] {
  let next = Math.floor(from / seconds) * seconds
  const start = next
  let index = candles.length
  while (index > 0 && candles[index - 1].time >= start) index--
  const groups: Candle[] = []
  /** 补上 time 之前没有成交的时段。 */
  const holdUntil = (time: number, last: Candle | undefined) => {
    for (; last && next < time; next += seconds) groups.push(holdCandle(last, next))
  }
  // 每秒重算一次，最多 48 小时的秒级 K 线，因此记住当前最高、最低价的数值，不重复解析。
  let [high, low] = [0, 0]
  for (; index < candles.length; index++) {
    const candle = candles[index]
    const time = Math.floor(candle.time / seconds) * seconds
    const group = groups.at(-1)
    const [candleHigh, candleLow] = [Number(candle.high), Number(candle.low)]
    if (group?.time !== time) {
      holdUntil(time, candles[index - 1])
      next = time + seconds
      groups.push({ ...candle, time });
      [high, low] = [candleHigh, candleLow]
      continue
    }
    group.close = candle.close
    if (candleHigh > high) [group.high, high] = [candle.high, candleHigh]
    if (candleLow < low) [group.low, low] = [candle.low, candleLow]
  }
  holdUntil(now + 1, candles.at(-1))
  return groups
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

/** 价格字符串（最多 18 位小数，可带负号）放大 10^18 倍。 */
function toAtto(value: string) {
  const [whole, fraction = ''] = value.replace('-', '').split('.')
  const atto = BigInt(whole + fraction.padEnd(18, '0'))
  return value.startsWith('-') ? -atto : atto
}

/** 四舍五入，正负对称。 */
function divideRounded(value: bigint, divisor: bigint) {
  const half = divisor / 2n
  return value < 0n ? -((-value + half) / divisor) : (value + half) / divisor
}

/**
 * 模拟的目标价：close 上浮或下浮 0.1%，四舍五入到 close 的小数位；至少两位小数、四位有效数字，0.1% 的差距不会被舍掉。
 * ponytail: 接口没有目标价，按项目负责人 2026-12-22 的决定在前端模拟、不加示例标识；接口提供目标价后删除。只用于展示。
 */
export function getSampleTarget(close: string, isAbove: boolean) {
  const [whole, fraction = ''] = close.split('.')
  const decimals = Math.max(fraction.length + Math.max(0, 4 - BigInt(whole + fraction).toString().length), 2)
  const digits = divideRounded(BigInt(whole + fraction.padEnd(decimals, '0')) * (isAbove ? 1001n : 999n), 1000n)
    .toString().padStart(decimals + 1, '0')
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
}

/** 有符号的“分”转为两位小数，例如 -3050n → "-30.50"。 */
function toCentsText(cents: bigint) {
  return cents < 0n ? `-${formatCents(-cents)}` : formatCents(cents)
}

/**
 * 钱包总值和 24 小时涨跌，以 USDT 计、两位小数的字符串，总值另有完整精度。原生币 GRAM（余额字段 ton）按行情接口的 GRAM/USDT 最新价和
 * 24 小时涨跌额折算，USD₮ 按 1:1。全程用 bigint；持有 GRAM 但没有价格时返回 null，不猜。只用于展示。
 * trend 按舍入前的涨跌判断：余额很少时涨跌额不足一分，百分比仍有涨跌。
 */
export function getWalletWorth(balances: WalletBalances, ton: { price: string | null; change: string | null } | undefined) {
  let total = balances.usdt
  let change: bigint | null = 0n
  if (balances.ton > 0n) {
    if (!ton?.price) return null
    // nanoTON × 10^18 倍价格 → 百万分之一 USDT。
    total += balances.ton * toAtto(ton.price) / 10n ** 21n
    change = ton.change === null ? null : balances.ton * toAtto(ton.change) / 10n ** 21n
  }
  const previous = change === null ? 0n : total - change
  const trend: Trend = change === null ? 'unknown' : change > 0n ? 'up' : change < 0n ? 'down' : 'flat'
  return {
    trend,
    total: formatCents(divideRounded(total, 10_000n)),
    /** 完整精度：USDT 的 6 位小数。 */
    exact: toFixedText(total, 6),
    change: change === null ? null : toCentsText(divideRounded(change, 10_000n)),
    // 相对 24 小时前的总值；没有涨跌（包括空钱包）时为 0，那时总值为 0 而现在不为 0 时没有百分比。
    percent: change === 0n ? '0.00' : change === null || previous <= 0n ? null : toCentsText(divideRounded(change * 10_000n, previous)),
  }
}

/** 有符号的定点数转为 decimals 位小数，例如 (-3050n, 2) → "-30.50"。 */
function toFixedText(value: bigint, decimals: number) {
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0')
  return `${value < 0n ? '-' : ''}${decimals ? `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}` : digits}`
}

/**
 * 走势图竖线处的涨跌：相对 pair 的 24 小时涨跌所用的参考价（最新价减涨跌额），price 的涨跌额（三者中最多的小数位，
 * 不舍入）和涨跌幅（四位小数）。竖线在最新一点时与接口的涨跌相同。缺少数据时为 null，参考价不为正时没有涨跌幅。只用于展示。
 */
export function getChangeAt(price: string | null, pair: { price: string | null; change: string | null } | undefined) {
  if (price === null || !pair || pair.price === null || pair.change === null) return { change: null, changePercent: null }
  const reference = toAtto(pair.price) - toAtto(pair.change)
  const change = toAtto(price) - reference
  const decimals = Math.max(...[price, pair.price, pair.change].map((value) => value.split('.')[1]?.length ?? 0))
  return {
    change: toFixedText(change / 10n ** BigInt(18 - decimals), decimals),
    changePercent: reference > 0n ? toFixedText(divideRounded(change * 1_000_000n, reference), 4) : null,
  }
}

/** 货币符号加数字。字母结尾的符号（Rp、kr、BTC）后留一个不换行空格；从右往左书写的符号会打乱数字的位置，改用货币代码。 */
function withUnit(text: string) {
  const { code, unit } = currentCurrency()
  if (/\p{Script=Arabic}/u.test(unit)) return `${code.toUpperCase()}\u00a0${text}`
  return /\p{Sc}$/u.test(unit) ? unit + text : `${unit}\u00a0${text}`
}

/**
 * 数字加千位分隔，atto 为金额的 10^18 倍，以 10^power 为单位。decimals 是换算单位之前的小数位，精确到十位、百位等时为负。
 */
function formatAtto(atto: bigint, decimals: number, power: 0 | 6 | 12 = 0, maxDigits = 18) {
  const digits = Math.min(maxDigits, Math.max(0, decimals + power))
  return formatPrice(toFixedText(divideRounded(atto, 10n ** BigInt(18 + power - digits)), digits)) + { 0: '', 6: 'M', 12: 'T' }[power]
}

/** 不带正负号的美元价换算成所选货币，结果为金额的 10^18 倍。 */
function toCurrencyAtto(value: string) {
  return divideRounded(toAtto(value) * toAtto(currentCurrency().rate.toFixed(18)), 10n ** 18n)
}

/**
 * 不带正负号的美元价按所选货币显示。有效数字与原价相近：小数位按汇率的数量级增减，例如 $1.2345 为 ¥199.82（日元）或
 * BTC 0.000024886。十亿以上（越南盾等的 BTC 价格）写成 2,261.13M，否则手机上放不下；isExact 时不缩写。汇率为 1 时原样显示。
 */
function formatConverted(value: string, isExact = false) {
  const { rate } = currentCurrency()
  if (rate === 1) return withUnit(formatPrice(value))
  const atto = toCurrencyAtto(value)
  const shift = -Math.log10(rate)
  const decimals = (value.split('.')[1]?.length ?? 0) + (shift > 1 ? Math.ceil(shift) : Math.trunc(shift))
  // 货币不写一位小数，补到两位。
  return withUnit(isExact || atto < 10n ** 27n ? formatAtto(atto, decimals === 1 ? 2 : decimals) : formatAtto(atto, decimals, 6, 2))
}

/** 图表右侧只有几十像素：刻度和最新价标签在百万以上缩写，例如 ₩116.04M。 */
const getChartPower = (atto: bigint) => (atto < 10n ** 24n ? 0 : atto < 10n ** 30n ? 6 : 12)

/** 蜡烛图的最新价标签。缩写时比刻度多一位，digits 是刻度的小数位。 */
export function formatLatest(value: string, digits: number) {
  const atto = toCurrencyAtto(value)
  const power = getChartPower(atto)
  return power ? withUnit(formatAtto(atto, digits + 1, power)) : formatUsd(value)
}

/** 美元价按所选货币显示，带货币符号，例如 $87,000.12 或 ¥581,770.80；报价币种为 USDT，按 1 美元计。 */
export function formatUsd(value: string | null | undefined) {
  return value == null ? '--' : formatConverted(value)
}

/** 同 formatUsd，但再大的金额也不缩写成 M。 */
export function formatExactUsd(value: string) {
  return formatConverted(value, true)
}

/** 带符号的涨跌额，例如 +$4.80，按所选货币显示。 */
export function formatDelta(value: string | null | undefined) {
  if (value == null) return '--'
  const sign = { up: '+', down: '-', flat: '', unknown: '' }[getTrend(value)]
  return sign + formatConverted(value.replace('-', ''))
}

/** 图表横轴的长度和时间刻度的间隔；barSeconds 只有蜡烛图有，为一根蜡烛的时长。 */
export type ChartRange = { label: TextKey; seconds: number; tickSeconds: number; barSeconds?: number }

/** 趋势图可选的展示窗口。 */
export const chartRanges: readonly ChartRange[] = [
  { label: 'range.1m', seconds: 60, tickSeconds: 15 },
  { label: 'range.5m', seconds: 300, tickSeconds: 60 },
  { label: 'range.15m', seconds: 900, tickSeconds: 180 },
  { label: 'range.1h', seconds: 3600, tickSeconds: 600 },
  { label: 'range.4h', seconds: 14_400, tickSeconds: 3600 },
  { label: 'range.1d', seconds: 86_400, tickSeconds: 14_400 },
]

/** 蜡烛图可选的周期，即一根蜡烛的时长；横轴固定为 30 根。日线从 UTC 零点开始，与交易所相同。 */
const candleSteps: readonly (Omit<ChartRange, 'seconds'> & { barSeconds: number })[] = [
  { label: 'range.1s', barSeconds: 1, tickSeconds: 10 },
  { label: 'range.1m', barSeconds: 60, tickSeconds: 300 },
  { label: 'range.5m', barSeconds: 300, tickSeconds: 1800 },
  { label: 'range.15m', barSeconds: 900, tickSeconds: 7200 },
  { label: 'range.1h', barSeconds: 3600, tickSeconds: 21_600 },
  { label: 'range.4h', barSeconds: 14_400, tickSeconds: 86_400 },
  { label: 'range.1d', barSeconds: 86_400, tickSeconds: 432_000 },
]

export const candlePeriods: readonly ChartRange[] = candleSteps.map((period) => ({ ...period, seconds: period.barSeconds * 30 }))

/**
 * 打开交易对或切换图表类型时默认展示的一项：最近 48 笔成交都在图内的最短一项，1 分钟趋势图和 1 秒蜡烛图放不下这么多，
 * 平均每 2.5 秒一笔即可；都不满足时为最长一项。BTC 每秒都有成交，仍是 1 分钟和 1 秒；其他币种常常几分钟才成交一次，
 * 固定用 1 分钟只能画出一条横线。candles 不能为空。
 */
export function getDefaultRange(ranges: readonly ChartRange[], candles: Candle[], now: number) {
  return ranges.find(({ seconds }) => (candles.at(-Math.min(48, seconds * 0.4)) ?? candles[0]).time > now - seconds)
    ?? ranges[ranges.length - 1]
}

/**
 * 蜡烛图最多读取的历史。
 * ponytail: 接口只有 1 秒 K 线，每小时一次请求，48 小时已是 48 次，因此 4 小时和 1 天周期画不满 30 根；
 * 接口能按周期返回 K 线后删除这个上限。
 */
export const maxHistorySeconds = 48 * 3600

/** 以 now 为终点展示 range 需要的第一秒。蜡烛图受上限截断时从上限内第一根完整的蜡烛开始，不画残缺的一根。 */
export function getRangeStart(now: number, { seconds, barSeconds }: ChartRange) {
  if (!barSeconds || seconds <= maxHistorySeconds) return now - seconds + 1
  return Math.ceil((now - maxHistorySeconds + 1) / barSeconds) * barSeconds
}

/** 纵轴 4 格，间隔取 1、2、5 的十进倍数，使刻度文字与网格线位置一致；digits 是刻度的小数位，间隔为十、百等时为负。 */
function getAxis(low: number, high: number) {
  for (let power = Math.floor(Math.log10((high - low) / 4 || high / 10_000 || 1)); ; power++) {
    for (const factor of [1, 2, 5]) {
      const step = factor * 10 ** power
      const bottom = Math.floor(low / step) * step
      if (bottom + 4 * step >= high) return { step, top: bottom + 4 * step, digits: -power }
    }
  }
}

/**
 * center（目标价）固定在正中间的纵轴：价格离它越近，刻度越细，上下各留 8%。高度按 1.25 倍分档，档内的变化不改刻度；
 * 比 held（正在显示的高度）更细的一档要多出 15% 的余量才换过去，刻度不来回跳。最小一档是 center 的 0.06%，几乎不动的
 * 币种不会被放大成剧烈波动。digits 按最小一档取，换档时刻度文字的宽度不变，文字与网格线最多差十分之一格。
 */
function getCenteredAxis(low: number, high: number, center: number, held: number) {
  const least = center * 0.0006
  const toLevel = (height: number) => Math.log(height / least) / Math.log(1.25)
  const needed = 2 * Math.max(high - center, center - low) / 0.84
  const level = Math.max(0, Math.ceil(toLevel(needed)), Math.min(Math.round(toLevel(held)), Math.ceil(toLevel(needed / 0.85))))
  const step = least * 1.25 ** level / 4
  return { step, top: center + 2 * step, digits: -Math.floor(Math.log10(least / 20)) }
}

const minuteFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dayFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' })

/** 横轴时间：刻度间隔不足 1 分钟时带秒，1 天以上时为日期。 */
export function formatTick(time: number, tickSeconds: number) {
  if (tickSeconds < 60) return formatTime(time)
  return (tickSeconds < 86_400 ? minuteFormat : dayFormat).format(time * 1000)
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
  /** 纵轴刻度在所选货币中的小数位，间隔为十、百等时为负。 */
  digits: number
}

/**
 * candles 不能为空。include 是纵轴必须包含的价格（目标价），趋势图中在正中间，那里只有目标价标签，没有刻度。hasWicks（蜡烛图）时纵轴按最高、最低价计算，
 * include 不居中：居中会把纵轴拉长几倍，蜡烛只剩一条线。坐标始终是美元价，刻度按 rate 换算后在所选货币中取整。
 * held 是趋势图正在显示的 height，见 getCenteredAxis。
 */
export function getChartTarget(candles: Candle[], seconds: number, include?: number, hasWicks = false, rate = 1, held = 0): ChartTarget {
  const last = candles[candles.length - 1]
  const { from, to } = getCandleWindow(last.time, seconds)
  const isCentered = !hasWicks && !!include
  // 趋势图画面最多比数据慢 2 秒，左边刚离开窗口的价格也算在内，不会画到图外。
  const start = hasWicks ? from : from - 2
  let [low, high] = [Infinity, -Infinity]
  for (let index = candles.length - 1; index >= 0 && candles[index].time >= start; index--) {
    const candle = candles[index]
    low = Math.min(low, Number(hasWicks ? candle.low : candle.close))
    high = Math.max(high, Number(hasWicks ? candle.high : candle.close))
  }
  if (include !== undefined) [low, high] = [Math.min(low, include), Math.max(high, include)]
  const { step, top, digits } = isCentered ? getCenteredAxis(low * rate, high * rate, include * rate, held * rate) : getAxis(low * rate, high * rate)
  return {
    candles, last, to, span: to - from, middle: (top - 2 * step) / rate, height: 4 * step / rate, digits,
    tickSeconds: chartRanges.find((range) => range.seconds >= seconds)?.tickSeconds ?? seconds,
    yTicks: (isCentered ? [0, 1, 3, 4] : [0, 1, 2, 3, 4]).map((line) => {
      const price = Math.abs(top - line * step)
      const text = price.toFixed(Math.min(18, Math.max(0, digits)))
      return { value: (isCentered ? price : Number(text)) / rate, label: withUnit(formatAtto(toAtto(text), digits, getChartPower(toAtto(text)))) }
    }),
  }
}

export type Point = [x: number, y: number]

const toFixed3 = (value: number) => Math.round(value * 1000) / 1000

/** 单调三次插值（同 d3 curveMonotoneX）在各点的切线。x 必须递增。 */
function getTangents(points: Point[]) {
  const slope = ([x0, y0]: Point, [x1, y1]: Point) => (y1 - y0) / (x1 - x0) || 0
  const tangents = points.map((point, index) => {
    const previous = points[index - 1]
    const next = points[index + 1]
    if (!previous || !next) return 0
    const left = slope(previous, point)
    const right = slope(point, next)
    const weighted = (left * (next[0] - point[0]) + right * (point[0] - previous[0])) / (next[0] - previous[0])
    return (Math.sign(left) + Math.sign(right)) * Math.min(Math.abs(left), Math.abs(right), Math.abs(weighted) / 2) || 0
  })
  const last = points.length - 1
  if (last === 1) tangents[0] = tangents[1] = slope(points[0], points[1])
  if (last > 1) {
    tangents[0] = (3 * slope(points[0], points[1]) - tangents[1]) / 2
    tangents[last] = (3 * slope(points[last - 1], points[last]) - tangents[last - 1]) / 2
  }
  return tangents
}

/**
 * 依次经过各点的平滑曲线，返回 SVG path 的 d。单调三次插值（同 d3 curveMonotoneX）：相邻两点之间的曲线不超出
 * 这两点的高低，不画出数据里没有的高点和低点。before、after 是相邻另一段线上的点，让两段在接点处方向一致。
 * x 必须递增。
 */
export function toSmoothPath(points: Point[], before?: Point, after?: Point) {
  if (points.length === 0) return ''
  const all = [...(before ? [before] : []), ...points, ...(after ? [after] : [])]
  const tangents = getTangents(all)
  const start = before ? 1 : 0
  let path = `M${toFixed3(all[start][0])},${toFixed3(all[start][1])}`
  for (let index = start; index < start + points.length - 1; index++) {
    const [x0, y0] = all[index]
    const [x1, y1] = all[index + 1]
    const third = (x1 - x0) / 3
    path += `C${toFixed3(x0 + third)},${toFixed3(y0 + third * tangents[index])} `
      + `${toFixed3(x1 - third)},${toFixed3(y1 - third * tangents[index + 1])} ${toFixed3(x1)},${toFixed3(y1)}`
  }
  return path
}

/**
 * toSmoothPath(points) 在 x 处的高度。一段曲线只取决于两端及其外侧各一个点，所以只需传入 x 附近的 4 个点，
 * 结果与整条曲线相同。x 早于第一个点时返回 null，不早于最后一个点时取最后一个点的高度。x 必须递增。
 */
export function getCurveY(points: Point[], x: number): number | null {
  if (points.length === 0 || x < points[0][0]) return null
  const index = points.findLastIndex(([pointX]) => pointX <= x)
  if (index === points.length - 1) return points[index][1]
  const start = Math.max(0, index - 1)
  const near = points.slice(start, index + 3)
  const tangents = getTangents(near)
  const [[x0, y0], [x1, y1]] = [near[index - start], near[index - start + 1]]
  const third = (x1 - x0) / 3
  const [control0, control1] = [y0 + third * tangents[index - start], y1 - third * tangents[index - start + 1]]
  const t = (x - x0) / (x1 - x0)
  return (1 - t) ** 3 * y0 + 3 * (1 - t) ** 2 * t * control0 + 3 * (1 - t) * t ** 2 * control1 + t ** 3 * y1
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
