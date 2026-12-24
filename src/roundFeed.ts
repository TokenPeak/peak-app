import { anySignal } from './api/http.ts'
import { maxCandles } from './api/marketApi.ts'
import type { Candle, CandleWindow, MarketPair, MarketResult } from './api/marketApi.ts'
import { chartRanges, getRangeStart } from './market.ts'
import type { ChartRange } from './market.ts'

// 本轮走势的行情流：每秒读取一次最新报价和新增 K 线，与所选时间范围无关。
// 时间范围只决定图表展示多长的窗口，缺少的历史 K 线另行补齐，不影响每秒读取。

const pollMs = 1000
/** 成交稀疏时本来就有空秒；连续 10 分钟没有 K 线则视为接口没有覆盖这段时间。 */
const maxGapSeconds = 600
/** 每次多读最近几秒，用来替换服务端修正过的 K 线。 */
const overlapSeconds = 10
/** 蜡烛图补历史时同时进行的请求数。 */
const parallelRequests = 6
const [firstRange] = chartRanges

export type RoundState = {
  pair?: MarketPair
  /** 按时间升序，同一秒只有一根；服务端漏掉的秒不补。 */
  candles: Candle[]
  /** 所选时间范围。 */
  range: ChartRange
  /** 图表正在展示的时间范围：所选范围的数据齐全后才切换。所选范围不可用后为 null，直到下一个可用的范围。 */
  shown: ChartRange | null
  /** partial：接口没有覆盖完整窗口，只用于趋势图，蜡烛图有多少画多少；failed：补历史 K 线的请求失败，随下一次读取重试。 */
  status: 'loading' | 'ready' | 'partial' | 'failed'
}

export const emptyRound: RoundState = { candles: [], range: firstRange, shown: firstRange, status: 'loading' }

/** 相同时间的 K 线以 fresh 为准，其余保留，因此重复响应不会让走势倒退。两个参数都按时间升序。 */
export function mergeCandles(old: Candle[], fresh: Candle[]) {
  if (!fresh.length) return old
  const start = old.findLastIndex(({ time }) => time < fresh[0].time) + 1
  const byTime = new Map([...old.slice(start), ...fresh].map((candle) => [candle.time, candle]))
  return [...old.slice(0, start), ...[...byTime.values()].sort((a, b) => a.time - b.time)]
}

/** from 之后有没有超过 maxGapSeconds 的空缺。 */
function hasGap(candles: Candle[], from: number) {
  let previous = from
  return candles.some(({ time }) => {
    if (time < from) return false
    const isGap = time - previous > maxGapSeconds
    previous = time
    return isGap
  })
}

export function makeRoundFeed(
  loadPair: (signal: AbortSignal) => Promise<MarketResult<MarketPair>>,
  loadCandles: (window: CandleWindow, signal: AbortSignal) => Promise<MarketResult<Candle[]>>,
) {
  let state = emptyRound
  /** 从这一秒到最后一根 K 线都已读取过。 */
  let coveredFrom = 0
  let history: AbortController | null = null
  let notify = () => {}

  function publish(change: Partial<RoundState>) {
    state = { ...state, ...change }
    notify()
  }

  /** 接口单次最多 3600 根，长窗口从最早的一段开始依次读取，缺口超过 maxGap 秒立即停止。不限缺口时同时读取几段。 */
  async function loadSpan({ from, to }: CandleWindow, signal: AbortSignal, maxGap = Infinity) {
    const candles: Candle[] = []
    let previous = from
    const windows: CandleWindow[] = []
    for (let start = from; start <= to; start += maxCandles) windows.push({ from: start, to: Math.min(start + maxCandles - 1, to) })
    const batch = maxGap === Infinity ? parallelRequests : 1
    for (let index = 0; index < windows.length; index += batch) {
      const pages = windows.slice(index, index + batch)
      const results = await Promise.all(pages.map((window) => loadCandles(window, signal)))
      for (const [page, result] of results.entries()) {
        if (result.status !== 'ready') return 'failed'
        for (const candle of result.data) {
          if (candle.time - previous > maxGap) return 'partial'
          previous = candle.time
          candles.push(candle)
        }
        if (pages[page].to - previous > maxGap) return 'partial'
      }
    }
    return candles
  }

  async function refresh(signal: AbortSignal) {
    const quote = await loadPair(signal)
    if (signal.aborted || quote.status !== 'ready') return
    const pair = quote.data
    const { updatedAt } = pair
    const last = state.candles.at(-1)
    // 比已展示的更早，是迟到的响应。
    if (last && (updatedAt === null || updatedAt < last.time)) return
    if (updatedAt === null) return publish({ pair })
    if (last?.time === updatedAt && last.close === pair.price && state.pair?.price === pair.price) return

    const from = Math.max(getRangeStart(updatedAt, state.shown ?? firstRange), last ? last.time - overlapSeconds + 1 : 0)
    const fresh = await loadSpan({ from, to: updatedAt }, signal)
    if (signal.aborted) return
    // K 线读取失败时先更新报价，下一次从最后一根 K 线继续读取。
    if (typeof fresh === 'string') return publish({ pair })
    if (last && from <= last.time) return publish({ pair, candles: mergeCandles(state.candles, fresh) })
    // 首次读取，或中断太久而与已有 K 线之间有空缺：从新的窗口重新开始。
    history?.abort()
    history = null
    coveredFrom = from
    publish({ pair, candles: fresh, status: 'loading' })
  }

  /** 补齐所选时间范围。数据齐全之前图表保持原窗口，新的选择会取消旧请求。 */
  async function fillRange(signal: AbortSignal) {
    const last = state.candles.at(-1)
    if (!last || history || state.status === 'ready' || state.status === 'partial') return
    const { range } = state
    const from = getRangeStart(last.time, range)
    if (from >= coveredFrom) {
      // 蜡烛图读过的历史可能带空缺，趋势图不能跨过空缺连线。
      return publish(!range.barSeconds && hasGap(state.candles, from) ? { shown: null, status: 'partial' } : { shown: range, status: 'ready' })
    }

    const request = new AbortController()
    history = request
    const older = await loadSpan({ from, to: coveredFrom - 1 }, anySignal(signal, request.signal), range.barSeconds ? undefined : maxGapSeconds)
    if (history !== request || signal.aborted) return
    history = null
    if (typeof older === 'string') return publish({ shown: null, status: older })
    coveredFrom = from
    publish({ candles: [...older, ...state.candles], shown: range, status: 'ready' })
  }

  let running: AbortSignal | null = null

  return {
    getState: () => state,
    setRange(range: ChartRange) {
      if (range === state.range) return
      history?.abort()
      history = null
      publish({ range, status: 'loading' })
      if (running) void fillRange(running)
    },
    /** 开始每秒读取，返回停止函数。上一次读取结束后才开始下一次，响应不会乱序。 */
    subscribe(listener: () => void) {
      const controller = new AbortController()
      const { signal } = controller
      let timer: ReturnType<typeof setTimeout>
      notify = listener
      running = signal
      async function poll() {
        const startedAt = Date.now()
        await refresh(signal)
        if (signal.aborted) return
        void fillRange(signal)
        timer = setTimeout(poll, Math.max(0, pollMs - (Date.now() - startedAt)))
      }
      void poll()
      return () => {
        controller.abort()
        clearTimeout(timer)
        history = null
        running = null
        notify = () => {}
      }
    },
  }
}
