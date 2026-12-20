import { useCallback, useEffect, useMemo, useState } from 'react'
import { marketOrigin } from './apiConfig.ts'
import { getCandleWindow } from './market.ts'
import { loadCandles, loadPair, loadPairs } from './marketApi.ts'
import type { MarketResult } from './marketApi.ts'

type Load<T> = (signal: AbortSignal) => Promise<MarketResult<T>>

export type MarketQuery<T> = { result: MarketResult<T> | null; isLoading: boolean; reload: () => void }

/** load 变化即为新请求：旧请求取消，旧结果不再返回。手动刷新期间保留上次结果。load 为 null 时不请求。 */
function useMarketQuery<T>(load: Load<T> | null): MarketQuery<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<{ load: Load<T>; attempt: number; result: MarketResult<T> } | null>(null)

  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(controller.signal).then((result) => {
      if (!controller.signal.aborted) setSettled({ load, attempt, result })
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

export function usePairs() {
  return useMarketQuery(loadAll)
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
