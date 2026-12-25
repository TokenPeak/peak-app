import { useCallback, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react'
import { marketOrigin } from './api/apiConfig.ts'
import { anySignal } from './api/http.ts'
import { chartRanges, getCandleWindow, getSampleTarget, maxHistorySeconds, sortPairs } from './market.ts'
import { loadCandles, loadPair, loadPairs, loadTrades } from './api/marketApi.ts'
import type { Activity, MarketPair, MarketResult } from './api/marketApi.ts'
import type { ChartRange } from './market.ts'
import { emptyMarket, makeMarketStore } from './marketStore.ts'
import { openMarketStream } from './marketStream.ts'
import { emptyRound, makeRoundFeed } from './roundFeed.ts'

/** 全应用唯一的行情状态。 */
export const market = makeMarketStore({
  loadPairs: (signal) => loadPairs(marketOrigin, signal),
  loadTrades: (code, window, signal) => loadTrades(marketOrigin, code, window, signal),
  openStream: (handlers) => marketOrigin ? openMarketStream(marketOrigin, handlers) : null,
})

const stayIdle = () => () => {}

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

/** 没有推送时列表读取报价的间隔。 */
const watchPairs = (listener: () => void) => market.subscribe(listener, 3000)
const getNoMarket = () => emptyMarket

/** 全部交易对的报价，停留期间持续更新；第一次读取完成前为 null。 */
function usePairs(isEnabled = true) {
  return useSyncExternalStore(isEnabled ? watchPairs : stayIdle, isEnabled ? market.getState : getNoMarket).result
}

const activityRefreshMs = 60_000
const activityTimeoutMs = 3000
const noPairs: MarketPair[] = []
// 留在内存里：换页或打开弹层时沿用上次的统计，列表不会先按别的顺序显示再跳动。
let lastActivity: ReadonlyMap<string, Activity> | null = null
let lastActivityAt = 0

/**
 * 首页、交易对页面和弹层的币种列表：报价同 usePairs，按最近 5 分钟的成交笔数、成交额和涨跌幅排序（sortPairs）。
 * 每分钟重新统计一次，推送可用时不需要请求（loadActivity）。读取失败的交易对沿用上次的统计。
 * 第一次统计完成前 isWaiting 为 true，最多等 3 秒。
 * ponytail: 列表接口没有成交笔数和成交量，没有推送时每次为每个交易对读一次秒级 K 线（共约 26 KB）；接口在列表里提供后改用它。
 */
export function useRankedPairs() {
  const result = usePairs()
  const isReady = result?.status === 'ready'
  const pairs = isReady ? result.data : noPairs
  const [activity, setActivity] = useState(lastActivity)

  const refresh = useEffectEvent(async (signal: AbortSignal) => {
    const next = new Map(lastActivity)
    await Promise.all(pairs.map(async ({ code }) => {
      const answer = await market.loadActivity(code, anySignal(signal, AbortSignal.timeout(activityTimeoutMs)))
      if (answer.status === 'ready') next.set(code, answer.data)
    }))
    if (signal.aborted) return
    lastActivity = next
    lastActivityAt = Date.now()
    setActivity(next)
  })
  useEffect(() => {
    if (!isReady) return
    const controller = new AbortController()
    let timer = 0
    const schedule = () => {
      timer = window.setTimeout(async () => {
        await refresh(controller.signal)
        if (!controller.signal.aborted) schedule()
      }, Math.max(0, lastActivityAt + activityRefreshMs - Date.now()))
    }
    schedule()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [isReady])

  const ranked = useMemo(() => sortPairs(pairs, activity ?? new Map()), [pairs, activity])
  return { result, pairs: ranked, isWaiting: !result || (isReady && !activity) }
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
 * 本轮的模拟目标价（getSampleTarget）：本轮开始前最后一笔成交的收盘价，双数轮上浮、单数轮下浮 0.1%。
 * roundStart 为本轮开始的 Unix 秒；code 缺省时不请求。请求失败 5 秒后重试；第一次读取完成前为 undefined，读取失败或从未成交时为 null。
 */
export function useSampleTarget(code: string | undefined, roundStart: number) {
  const load = useMemo(() => code ? (signal: AbortSignal) =>
    loadCandles(marketOrigin, code, { from: roundStart - maxHistorySeconds, to: roundStart - 1, limit: 1 }, signal) : null, [code, roundStart])
  const { result, isLoading, reload } = useMarketQuery(load)
  const isFailed = result?.status === 'error'
  useEffect(() => {
    if (!isFailed || isLoading) return
    const timer = setTimeout(reload, 5000)
    return () => clearTimeout(timer)
  }, [isFailed, isLoading, reload])
  if (!result) return undefined
  const close = result.status === 'ready' ? result.data.at(-1)?.close : undefined
  return close ? getSampleTarget(close, roundStart % 600 === 0) : null
}

const getEmptyRound = () => emptyRound

/** 本轮走势的行情：未指定交易对时取列表第一个，停留期间持续更新；离开页面或更换交易对后停止。 */
export function useRoundMarket(chosen: { code: string; base: string; quote: string } | undefined, isEnabled: boolean) {
  const pairs = usePairs(isEnabled && !chosen)
  const selected = chosen ?? (pairs?.status === 'ready' ? pairs.data[0] : undefined)
  const code = selected?.code
  // 图表类型留在页面里，更换交易对时保持；具体范围由行情流按这个币种的成交疏密选择。
  const [ranges, setRanges] = useState(chartRanges)
  const feed = useMemo(() => (isEnabled && code && marketOrigin ? makeRoundFeed(
    market, code, (window, signal) => loadCandles(marketOrigin, code, window, signal),
  ) : null), [isEnabled, code])
  const state = useSyncExternalStore(feed?.subscribe ?? stayIdle, feed?.getState ?? getEmptyRound)
  useEffect(() => feed?.setRanges(ranges), [feed, ranges])
  return {
    selected, data: state.pair, candles: state.candles, now: state.now, range: state.range, shown: state.shown, status: state.status,
    /** 第一次读取还没有结果；没有接口配置时不会有结果，不算加载。 */
    isLoading: isEnabled && !!marketOrigin && (code ? state.status === 'loading' && !state.candles.length : !pairs),
    ranges, setRanges, setRange: (range: ChartRange) => feed?.setRange(range),
  }
}

export type RoundMarket = ReturnType<typeof useRoundMarket>
