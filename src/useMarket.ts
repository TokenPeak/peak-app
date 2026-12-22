import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { marketOrigin } from './api/apiConfig.ts'
import { getCandleWindow, getSampleTarget } from './market.ts'
import { loadCandles, loadPair, loadPairs } from './api/marketApi.ts'
import type { MarketResult } from './api/marketApi.ts'
import { emptyRound, makeRoundFeed } from './roundFeed.ts'

type Load<T> = (signal: AbortSignal) => Promise<MarketResult<T>>

export type MarketQuery<T> = { result: MarketResult<T> | null; isLoading: boolean; reload: () => void }

/**
 * load 变化即为新请求：旧请求取消，旧结果不再返回。刷新期间保留上次结果；刷新失败时也保留上次成功的结果，
 * 同本轮走势。load 为 null 时不请求。
 */
function useMarketQuery<T>(load: Load<T> | null): MarketQuery<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<{ load: Load<T>; attempt: number; result: MarketResult<T> } | null>(null)

  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setSettled((previous) => result.status !== 'ready' && previous?.load === load && previous.result.status === 'ready'
        ? { ...previous, attempt } : { load, attempt, result })
    })
    return () => controller.abort()
  }, [load, attempt])

  const isCurrent = !!load && settled?.load === load
  return {
    result: isCurrent ? settled.result : null,
    isLoading: !!load && !(isCurrent && settled.attempt === attempt),
    reload: useCallback(() => setAttempt((value) => value + 1), []),
  }
}

const loadAll = (signal: AbortSignal) => loadPairs(marketOrigin, signal)

// ponytail: 固定间隔轮询；需要更快或按需推送时再换。
const pairsRefreshMs = 3000

/** 全部交易对的报价：上一次请求结束 3 秒后再取一次，停留期间持续更新。 */
export function usePairs(isEnabled = true) {
  const query = useMarketQuery(isEnabled ? loadAll : null)
  const { result, isLoading, reload } = query
  const isUnconfigured = result?.status === 'unconfigured'
  useEffect(() => {
    if (!isEnabled || isLoading || isUnconfigured) return
    const timer = setTimeout(reload, pairsRefreshMs)
    return () => clearTimeout(timer)
  }, [isEnabled, isLoading, isUnconfigured, reload])
  return query
}

export function usePair(code: string) {
  return useMarketQuery(useCallback((signal: AbortSignal) => loadPair(marketOrigin, code, signal), [code]))
}

/** updatedAt 为 null 表示还没有最新 K 线时间，此时不请求。 */
export function useCandles(code: string, updatedAt: number | null, seconds: number) {
  const load = useMemo(() => updatedAt === null ? null : (signal: AbortSignal) =>
    loadCandles(marketOrigin, code, getCandleWindow(updatedAt, seconds), signal), [code, updatedAt, seconds])
  return useMarketQuery(load)
}

/**
 * 本轮的模拟目标价（getSampleTarget）：上一轮最后 10 分钟内最后一根 K 线的收盘价，双数轮上浮、单数轮下浮 0.1%。
 * roundStart 为本轮开始的 Unix 秒；code 缺省时不请求。请求失败 5 秒后重试，上一轮没有成交时本轮没有目标价。
 */
export function useSampleTarget(code: string | undefined, roundStart: number) {
  const load = useMemo(() => code ? (signal: AbortSignal) =>
    loadCandles(marketOrigin, code, { from: roundStart - 600, to: roundStart - 1 }, signal) : null, [code, roundStart])
  const { result, isLoading, reload } = useMarketQuery(load)
  const isFailed = result?.status === 'error'
  useEffect(() => {
    if (!isFailed || isLoading) return
    const timer = setTimeout(reload, 5000)
    return () => clearTimeout(timer)
  }, [isFailed, isLoading, reload])
  const close = result?.status === 'ready' ? result.data.at(-1)?.close : undefined
  return close ? getSampleTarget(close, roundStart % 600 === 0) : null
}

const stayIdle = () => () => {}
const getEmptyRound = () => emptyRound

/** 本轮走势的行情：未指定交易对时取列表第一个，停留期间每秒更新；离开页面或更换交易对后停止。 */
export function useRoundMarket(chosen: { code: string; base: string; quote: string } | undefined, isEnabled: boolean) {
  const pairs = usePairs(isEnabled && !chosen)
  const selected = chosen ?? (pairs.result?.status === 'ready' ? pairs.result.data[0] : undefined)
  const code = selected?.code
  const [seconds, setSeconds] = useState(emptyRound.seconds)
  const feed = useMemo(() => (isEnabled && code && marketOrigin ? makeRoundFeed(
    (signal) => loadPair(marketOrigin, code, signal),
    (window, signal) => loadCandles(marketOrigin, code, window, signal),
  ) : null), [isEnabled, code])
  const state = useSyncExternalStore(feed?.subscribe ?? stayIdle, feed?.getState ?? getEmptyRound)
  useEffect(() => feed?.setRange(seconds), [feed, seconds])
  return { selected, data: state.pair, candles: state.candles, shown: state.shown, status: state.status, seconds, setSeconds }
}

export type RoundMarket = ReturnType<typeof useRoundMarket>
