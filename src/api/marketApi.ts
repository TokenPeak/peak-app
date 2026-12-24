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

/** from、to 均为 Unix 秒并且包含在内。 */
export type CandleWindow = { from: number; to: number }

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

function parseCandles(value: unknown, { from, to }: CandleWindow): Candle[] | null {
  if (!Array.isArray(value) || value.length > maxCandles) return null
  const candles = value.map(parseCandle)
  if (!candles.every((candle) => candle !== null)) return null
  const isOrdered = candles.every(({ time }, index) =>
    time >= from && time <= to && (index === 0 || time > candles[index - 1].time))
  return isOrdered ? candles : null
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

export async function loadCandles(
  origin: string | null, code: string, window: CandleWindow, signal: AbortSignal,
): Promise<MarketResult<Candle[]>> {
  const limit = window.to - window.from + 1
  if (!isPairCode(code)) return { status: 'notFound' }
  if (!isTime(window.from) || !isTime(window.to) || limit < 1 || limit > maxCandles) return { status: 'error' }
  return getMarket(origin, `/${code}/candles?limit=${limit}&from=${window.from}&to=${window.to}`, signal,
    (data) => isObject(data) && data.code === code ? parseCandles(data.candles, window) : null)
}
