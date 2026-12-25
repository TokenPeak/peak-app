import { anySignal, fetchEnvelope, hasText, isObject } from './http.ts'

// 公开只读行情，不带身份信息。字段以契约（/v3/api-docs，2026-12-24）为准，
// 只读取界面用到的字段并逐项校验；不符时整体按错误处理。

/** 价格保持服务端的十进制字符串；没有采集数据时为 null，界面显示为未知。 */
export type MarketPair = {
  code: string
  base: string
  quote: string
  price: string | null
  change: string | null
  changePercent: string | null
  high: string | null
  low: string | null
  /** 最新一根 K 线的时间，Unix 秒；没有行情时为 null。 */
  updatedAt: number | null
}

export type Candle = { time: number; open: string; high: string; low: string; close: string }

/** 成交笔数和以报价币计的成交额，只用于列表排序，不展示也不参与金额计算，所以成交额用浮点数。 */
export type Activity = { trades: number; turnover: number }

/** 一秒内的成交统计。 */
export type Trades = Activity & { time: number }

/** 实时推送的一秒：K 线加成交统计。迟到的成交会让服务端重新推送同一秒。 */
export type StreamCandle = Candle & Trades & { code: string }

/** from、to 均为 Unix 秒并且包含在内；窗口内超过 limit 根时接口返回最新的 limit 根，缺省为单次上限。 */
export type CandleWindow = { from: number; to: number; limit?: number }

export type MarketResult<T> =
  | { status: 'ready'; data: T }
  | { status: 'unconfigured' | 'notFound' | 'error' }

/** 接口单次最多返回的 K 线数。 */
export const maxCandles = 3600

/** 交易对代码会放进请求路径，只接受安全的短代码，例如 BTC-USDT。 */
export function isPairCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(value)
}

function isPrice(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,20}(\.\d{1,18})?$/.test(value)
}

function isSigned(value: unknown): value is string {
  return typeof value === 'string' && isPrice(value.replace(/^-/, ''))
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isNullOr<T>(value: unknown, check: (value: unknown) => value is T): value is T | null {
  return value === null || check(value)
}

function parsePair(value: unknown): MarketPair | null {
  if (!isObject(value)) return null
  const { code, baseSymbol, quoteSymbol, latestPrice, change, changePercent, high24h, low24h } = value
  // 契约用 0 表示还没有行情，与价格的 null 含义相同。
  const latestCandleAt = value.latestCandleAt === 0 ? null : value.latestCandleAt
  if (!isPairCode(code) || !hasText(baseSymbol) || !hasText(quoteSymbol)
    || !isNullOr(latestPrice, isPrice) || !isNullOr(change, isSigned) || !isNullOr(changePercent, isSigned)
    || !isNullOr(high24h, isPrice) || !isNullOr(low24h, isPrice) || !isNullOr(latestCandleAt, isTime)) return null
  return {
    code, base: baseSymbol, quote: quoteSymbol, price: latestPrice, change, changePercent,
    high: high24h, low: low24h, updatedAt: latestCandleAt,
  }
}

function parsePairs(value: unknown): MarketPair[] | null {
  if (!Array.isArray(value)) return null
  const pairs = value.map(parsePair)
  if (!pairs.every((pair) => pair !== null)) return null
  return new Set(pairs.map((pair) => pair.code)).size === pairs.length ? pairs : null
}

function parseCandle(value: unknown): Candle | null {
  if (!isObject(value)) return null
  const { time, open, high, low, close } = value
  if (!isTime(time) || !isPrice(open) || !isPrice(high) || !isPrice(low) || !isPrice(close)) return null
  return { time, open, high, low, close }
}

function parseCandles(value: unknown, { from, to, limit = maxCandles }: CandleWindow): Candle[] | null {
  if (!Array.isArray(value) || value.length > limit) return null
  const candles = value.map(parseCandle)
  if (!candles.every((candle) => candle !== null)) return null
  const isOrdered = candles.every(({ time }, index) =>
    time >= from && time <= to && (index === 0 || time > candles[index - 1].time))
  return isOrdered ? candles : null
}

/** 各币种的单位不同，成交量乘以收盘价后才能互相比较。 */
function parseTrades(value: unknown): Trades | null {
  if (!isObject(value)) return null
  const { time, close, volume, tradeCount } = value
  if (!isTime(time) || !isPrice(close) || !isPrice(volume)
    || typeof tradeCount !== 'number' || !Number.isSafeInteger(tradeCount) || tradeCount < 0) return null
  return { time, trades: tradeCount, turnover: Number(volume) * Number(close) }
}

function parseTradeList(value: unknown): Trades[] | null {
  if (!Array.isArray(value)) return null
  const list = value.map(parseTrades)
  return list.every((item) => item !== null) ? list : null
}

/**
 * 行情 WebSocket（/ws/market）推送的一条 candle 消息，格式不符时为 null。
 * 契约（/v3/api-docs）没有这个地址；字段取自 2026-12-26 的实际推送，与 K 线接口相同，交易对代码在 pair 里。
 */
export function parseStreamCandle(value: unknown): StreamCandle | null {
  const candle = parseCandle(value)
  const trades = parseTrades(value)
  if (!isObject(value) || !candle || !trades || !isPairCode(value.pair)) return null
  return { ...candle, ...trades, code: value.pair }
}

async function getMarket<T>(
  origin: string | null, path: string, signal: AbortSignal, parse: (data: unknown) => T | null,
): Promise<MarketResult<T>> {
  if (!origin) return { status: 'unconfigured' }
  const result = await fetchEnvelope(origin + '/api/market/pairs' + path, anySignal(signal, AbortSignal.timeout(10_000)))
  if (result.status !== 'ok') return { status: 'error' }
  // 40401“交易对不存在或未启用”来自实际响应，契约的业务码列表中没有。
  if (result.code === 40401) return { status: 'notFound' }
  const data = result.code === 0 ? parse(result.data) : null
  return data === null ? { status: 'error' } : { status: 'ready', data }
}

export function loadPairs(origin: string | null, signal: AbortSignal) {
  return getMarket(origin, '', signal, parsePairs)
}

export async function loadPair(origin: string | null, code: string, signal: AbortSignal): Promise<MarketResult<MarketPair>> {
  if (!isPairCode(code)) return { status: 'notFound' }
  return getMarket(origin, '/' + code, signal, (data) => {
    const pair = parsePair(data)
    return pair?.code === code ? pair : null
  })
}

/**
 * 行情服务此刻的时间（Unix 秒）：全部交易对里最新一根 K 线的时间，没有任何行情时为 0。一个币种没有成交时它仍然前进，
 * 说明行情在正常采集、价格没有变；行情服务中断时停住。不依赖设备时钟。
 */
export function getServiceTime(pairs: readonly MarketPair[]) {
  return Math.max(0, ...pairs.map(({ updatedAt }) => updatedAt ?? 0))
}

async function loadSeconds<T>(
  origin: string | null, code: string, window: CandleWindow, signal: AbortSignal, parse: (candles: unknown) => T | null,
): Promise<MarketResult<T>> {
  const limit = Math.min(window.limit ?? maxCandles, window.to - window.from + 1)
  if (!isPairCode(code)) return { status: 'notFound' }
  if (!isTime(window.from) || !isTime(window.to) || !(limit >= 1)) return { status: 'error' }
  return getMarket(origin, `/${code}/candles?limit=${limit}&from=${window.from}&to=${window.to}`, signal,
    (data) => isObject(data) && data.code === code ? parse(data.candles) : null)
}

export function loadCandles(origin: string | null, code: string, window: CandleWindow, signal: AbortSignal) {
  return loadSeconds(origin, code, window, signal, (candles) => parseCandles(candles, window))
}

/** 列表接口没有成交笔数和成交量，从这个交易对的秒级 K 线读取。 */
export function loadTrades(origin: string | null, code: string, window: CandleWindow, signal: AbortSignal) {
  return loadSeconds(origin, code, window, signal, parseTradeList)
}
