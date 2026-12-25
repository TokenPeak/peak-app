import { anySignal } from './api/http.ts'
import { maxCandles } from './api/marketApi.ts'
import type { Candle, CandleWindow, MarketPair, MarketResult } from './api/marketApi.ts'
import { chartRanges, getDefaultRange, getRangeStart, maxHistorySeconds, mergeSeconds } from './market.ts'
import type { ChartRange } from './market.ts'
import { syncSeconds } from './marketStore.ts'
import type { MarketStore } from './marketStore.ts'

// 本轮走势的行情流：随行情状态（marketStore.ts）更新报价和新增 K 线，与所选时间范围无关。推送可用时 K 线直接来自推送，
// 否则从接口读取缺少的部分。时间范围只决定图表展示多长的窗口，缺少的历史 K 线另行补齐，不影响更新。

/** 没有推送时读取报价的间隔。 */
const pollMs = 1000
/** 首次读取的根数：够选出默认范围，BTC 的 1 分钟也不用再读一次。 */
const firstCount = 90
/** 每次多读最近几秒，用来替换服务端修正过的 K 线（迟到的成交）。 */
const overlapSeconds = 10
/** 补历史时同时进行的请求数。 */
const parallelRequests = 6

export type RoundState = {
  pair?: MarketPair
  /** 按时间升序，同一秒只有一根；没有成交的秒没有对应的一根。 */
  candles: Candle[]
  /** 行情服务此刻的时间（getServiceTime），图表的右端。 */
  now: number
  /** 所选时间范围；首次读取之前还没有默认范围，为 null。 */
  range: ChartRange | null
  /** 图表正在展示的时间范围：所选范围的数据读完后才切换。读取失败后为 null，直到重试成功。 */
  shown: ChartRange | null
  /** ready：所选范围已读完，成交有多少画多少；failed：读取失败，随下一次读取重试。 */
  status: 'loading' | 'ready' | 'failed'
}

export const emptyRound: RoundState = { candles: [], now: 0, range: null, shown: null, status: 'loading' }

export function makeRoundFeed(
  market: Pick<MarketStore, 'getState' | 'subscribe' | 'getReceived'>,
  code: string,
  loadCandles: (window: CandleWindow, signal: AbortSignal) => Promise<MarketResult<Candle[]>>,
) {
  let state = emptyRound
  /** 从这一秒到最后一根 K 线都已读取过。 */
  let coveredFrom = 0
  /** 到这一秒为止的成交都已知道；之后的推送可以直接接上。 */
  let knownTo = 0
  /** 上一次从接口读取 K 线时的服务时间。 */
  let syncedTo = 0
  let history: AbortController | null = null
  let notify = () => {}
  /** 当前图表类型可选的范围，以及每种类型上次展示的一项，切换回来时恢复。 */
  let ranges = chartRanges
  const lastRanges = new Map<readonly ChartRange[], ChartRange>()

  function publish(change: Partial<RoundState>) {
    state = { ...state, ...change }
    notify()
  }

  /** 窗口内的全部 K 线，失败时为 null。成交稀疏时一次就能读完；取满单次上限时，其余部分按小时分段，同时读取几段。 */
  async function loadSpan({ from, to }: CandleWindow, signal: AbortSignal) {
    const newest = await loadCandles({ from, to }, signal)
    if (newest.status !== 'ready') return null
    if (newest.data.length < maxCandles) return newest.data
    const end = newest.data[0].time - 1
    const windows: CandleWindow[] = []
    for (let start = from; start <= end; start += maxCandles) windows.push({ from: start, to: Math.min(start + maxCandles - 1, end) })
    const pages: Candle[][] = []
    for (let index = 0; index < windows.length; index += parallelRequests) {
      const results = await Promise.all(windows.slice(index, index + parallelRequests).map((window) => loadCandles(window, signal)))
      for (const result of results) {
        if (result.status !== 'ready') return null
        pages.push(result.data)
      }
    }
    return [...pages.flat(), ...newest.data]
  }

  /** 推送可用时定期用接口核对最近的 K 线，补上推送漏掉的几秒；不阻塞更新，失败后随下一次更新重试。 */
  async function sync(now: number, signal: AbortSignal) {
    const from = syncedTo
    syncedTo = now
    const fresh = await loadCandles({ from: from - overlapSeconds + 1, to: now, limit: maxCandles }, signal)
    if (signal.aborted) return
    if (fresh.status === 'ready') publish({ candles: mergeSeconds(state.candles, fresh.data) })
    else syncedTo = from
  }

  async function refresh(signal: AbortSignal) {
    const { result, now: serviceNow } = market.getState()
    if (!result) return
    const pair = result.status === 'ready' ? result.data.find((item) => item.code === code) : undefined
    // 还没有任何数据时说明读取失败，已有数据时保留，随下一次更新重试。
    if (!pair) return state.pair ? undefined : publish({ status: 'failed' })
    const { updatedAt } = pair
    const last = state.candles.at(-1)
    // 比已展示的更早，是迟到的响应。
    if (last && (updatedAt === null || updatedAt < last.time)) return
    const now = Math.max(state.now, serviceNow)
    if (updatedAt === null) return publish({ pair, now, status: 'ready' })

    // 推送从 knownTo 起没有遗漏时直接接上；最近几秒里被重新推送的也要替换。
    const received = last ? market.getReceived(code, knownTo) : null
    let { candles } = state
    if (last && received) {
      const recent = new Set(candles.slice(-overlapSeconds))
      candles = mergeSeconds(candles, received.filter((candle) => candle.time > last.time - overlapSeconds && !recent.has(candle)))
    }
    const newest = candles.at(-1)
    if (newest?.time === updatedAt && newest.close === pair.price) {
      knownTo = now
      if (candles !== state.candles || now !== state.now || state.pair?.price !== pair.price) publish({ pair, now, candles })
      if (received && now - syncedTo >= syncSeconds) void sync(now, signal)
      return
    }

    const window = last ? { from: Math.min(last.time, syncedTo) - overlapSeconds + 1, to: now, limit: maxCandles }
      : { from: Math.max(1, now - maxHistorySeconds + 1), to: now, limit: firstCount }
    const fresh = await loadCandles(window, signal)
    if (signal.aborted) return
    // K 线读取失败时先更新报价，下一次从最后一根 K 线继续读取。
    if (fresh.status !== 'ready') return publish(last ? { pair } : { pair, status: 'failed' })
    knownTo = syncedTo = now
    const { data } = fresh
    if (last && data.length < maxCandles) return publish({ pair, now, candles: mergeSeconds(state.candles, data) })
    if (!data.length) return publish({ pair, now, status: 'ready' })
    // 首次读取，或中断太久、单次读不完漏掉的部分：从这一段重新开始，所选范围由 fillRange 补齐。
    history?.abort()
    history = null
    coveredFrom = data.length < window.limit ? window.from : data[0].time
    publish({ pair, now, candles: data, range: state.range ?? getDefaultRange(ranges, data, now), status: 'loading' })
  }

  /** 补齐所选时间范围。读完之前图表保持原窗口，新的选择会取消旧请求。 */
  async function fillRange(signal: AbortSignal) {
    const { range, now } = state
    if (!range || !state.candles.length || history || state.status === 'ready') return
    lastRanges.set(ranges, range)
    const from = getRangeStart(now, range)
    if (from >= coveredFrom) return publish({ shown: range, status: 'ready' })

    const request = new AbortController()
    history = request
    const either = anySignal(signal, request.signal)
    // 窗口开始时的价格是更早的最后一笔成交，单独读取这一根。
    const [older, previous] = await Promise.all([
      loadSpan({ from, to: coveredFrom - 1 }, either),
      loadCandles({ from: Math.max(1, from - maxHistorySeconds), to: from - 1, limit: 1 }, either),
    ])
    if (history !== request || signal.aborted) return
    history = null
    if (!older || previous.status !== 'ready') return publish({ shown: null, status: 'failed' })
    coveredFrom = previous.data[0]?.time ?? from
    publish({ candles: [...previous.data, ...older, ...state.candles], shown: range, status: 'ready' })
  }

  let running: AbortSignal | null = null

  function setRange(range: ChartRange | null) {
    if (range === state.range) return
    history?.abort()
    history = null
    publish({ range, status: 'loading' })
    if (running) void fillRange(running)
  }

  return {
    getState: () => state,
    setRange,
    /** 切换图表类型：恢复这种类型上次展示的范围，第一次切换时按成交疏密选择。 */
    setRanges(next: readonly ChartRange[]) {
      if (next === ranges) return
      ranges = next
      setRange(lastRanges.get(next) ?? (state.candles.length ? getDefaultRange(next, state.candles, state.now) : null))
    },
    /** 开始随行情状态更新，返回停止函数。上一次更新结束后才开始下一次，响应不会乱序。 */
    subscribe(listener: () => void) {
      const controller = new AbortController()
      const { signal } = controller
      let isBusy = false
      notify = listener
      running = signal
      async function update() {
        if (isBusy) return
        isBusy = true
        let used
        do {
          used = market.getState()
          await refresh(signal)
          if (signal.aborted) return
          void fillRange(signal)
        } while (used !== market.getState())
        isBusy = false
      }
      const unsubscribe = market.subscribe(() => void update(), pollMs)
      void update()
      return () => {
        controller.abort()
        unsubscribe()
        history = null
        running = null
        notify = () => {}
      }
    },
  }
}
