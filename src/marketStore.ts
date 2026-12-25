import { getServiceTime } from './api/marketApi.ts'
import type { Activity, CandleWindow, MarketPair, MarketResult, StreamCandle, Trades } from './api/marketApi.ts'
import { getChangeAt, mergeSeconds, sumTrades } from './market.ts'
import type { MarketStream, StreamHandlers } from './marketStream.ts'

// 行情状态：首页、交易对列表和本轮走势共用同一份报价和同一个连接。
// 推送可用时由推送更新，接口只每 30 秒核对一次；连接中、断开或推送安静太久时，按页面需要的间隔轮询接口。

/** 推送可用时核对的间隔：更正涨跌的 24 小时参考价，并补上推送漏掉的数据。 */
export const syncSeconds = 30
/** 最后一个页面离开后，连接再保留多久。切换页面时不用重新连接。 */
const lingerMs = 30_000
/** 每秒的推送在约 20 毫秒内陆续到达，合并成一次更新。 */
const flushMs = 50
/** 列表按最近多久的成交排序，也是推送数据保留的时长。 */
const activitySeconds = 300

export type MarketState = {
  /** 全部交易对的报价；第一次读取完成前为 null。之后的读取失败时保留上次的报价。 */
  result: MarketResult<MarketPair[]> | null
  /** 行情服务此刻的时间（getServiceTime）。 */
  now: number
}

export const emptyMarket: MarketState = { result: null, now: 0 }

type MarketSource = {
  loadPairs: (signal: AbortSignal) => Promise<MarketResult<MarketPair[]>>
  loadTrades: (code: string, window: CandleWindow, signal: AbortSignal) => Promise<MarketResult<Trades[]>>
  /** 没有接口配置时为 null。 */
  openStream: (handlers: StreamHandlers) => MarketStream | null
}

/** 用推送的一秒更新报价，涨跌相对同一个 24 小时参考价重新计算；最高、最低价等下一次核对。更早的一秒不改报价。 */
function applyCandle(pair: MarketPair, candle: StreamCandle | undefined): MarketPair {
  if (!candle || candle.time < (pair.updatedAt ?? 0)) return pair
  return { ...pair, ...getChangeAt(candle.close, pair), price: candle.close, updatedAt: candle.time }
}

export function makeMarketStore({ loadPairs, loadTrades, openStream }: MarketSource) {
  let state = emptyMarket
  /** 正在使用行情的页面，和各自在没有推送时需要的轮询间隔。 */
  const watchers = new Map<() => void, number>()
  let isRunning = false
  let stream: MarketStream | null = null
  let request: AbortController | null = null
  let requestedAt = 0
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let lingerTimer: ReturnType<typeof setTimeout> | undefined
  let flushTimer: ReturnType<typeof setTimeout> | undefined

  /** 推送从这一秒之后是完整的；null 表示推送不可用。 */
  let streamFrom: number | null = null
  /** 推送可用后已用接口补过断线期间的数据，此后只靠推送。 */
  let isLive = false
  /** 推送收到的数据，按交易对分开。 */
  const received = new Map<string, StreamCandle[]>()
  /** 还没有更新到报价的数据，每个交易对只留最新一秒。 */
  const waiting = new Map<string, StreamCandle>()
  /** 推送开始之前的成交统计，读取一次后与推送衔接。 */
  const earlier = new Map<string, Trades[]>()

  function notify() {
    for (const listener of [...watchers.keys()]) listener()
  }

  function schedule() {
    clearTimeout(pollTimer)
    if (!watchers.size || request) return
    const interval = isLive ? syncSeconds * 1000 : Math.min(...watchers.values())
    pollTimer = setTimeout(read, Math.max(0, requestedAt + interval - Date.now()))
  }

  /** 立即读取全部报价，取代还没有完成的读取。读完后才安排下一次，响应不会乱序。 */
  function read() {
    request?.abort()
    clearTimeout(pollTimer)
    const { signal } = request = new AbortController()
    requestedAt = Date.now()
    void loadPairs(signal).then((result) => {
      if (signal.aborted) return
      request = null
      if (result.status === 'ready') {
        // 推送可用时会重新读取，因此这次读取一定在推送开始之后，两者之间没有空档。
        isLive = streamFrom !== null
        const data = result.data.map((pair) => {
          const last = received.get(pair.code)?.at(-1)
          return last && last.time > (pair.updatedAt ?? 0) ? applyCandle(pair, last) : pair
        })
        state = { result: { status: 'ready', data }, now: Math.max(state.now, getServiceTime(data)) }
        stream?.setPairs(data.map(({ code }) => code))
      } else if (state.result?.status !== 'ready') {
        state = { ...state, result }
      }
      notify()
      if (result.status !== 'unconfigured') schedule()
    })
  }

  function flush() {
    flushTimer = undefined
    if (!isLive || state.result?.status !== 'ready') return
    const data = state.result.data.map((pair) => applyCandle(pair, waiting.get(pair.code)))
    state = { result: { status: 'ready', data }, now: Math.max(state.now, getServiceTime(data)) }
    waiting.clear()
    notify()
  }

  function forgetStream() {
    streamFrom = null
    isLive = false
    received.clear()
    waiting.clear()
    earlier.clear()
  }

  function start() {
    isRunning = true
    stream = openStream({
      onStart(from) {
        streamFrom = from
        read()
      },
      onCandle(candle) {
        const { code, time } = candle
        received.set(code, mergeSeconds(received.get(code) ?? [], [candle]).filter((second) => second.time > time - activitySeconds))
        if (time >= (waiting.get(code)?.time ?? 0)) waiting.set(code, candle)
        flushTimer ??= setTimeout(flush, flushMs)
      },
      onStop() {
        forgetStream()
        read()
      },
    })
    read()
  }

  function stop() {
    isRunning = false
    stream?.close()
    stream = null
    request?.abort()
    request = null
    clearTimeout(pollTimer)
    clearTimeout(lingerTimer)
    clearTimeout(flushTimer)
    flushTimer = undefined
    forgetStream()
    state = emptyMarket
  }

  return {
    getState: () => state,
    /** 页面开始使用行情，返回停止函数。listener 在每次读取完成和每批推送后调用，即使数据没有变化。 */
    subscribe(listener: () => void, pollMs: number) {
      watchers.set(listener, pollMs)
      clearTimeout(lingerTimer)
      if (isRunning) schedule()
      else start()
      return () => {
        watchers.delete(listener)
        schedule()
        if (!watchers.size) lingerTimer = setTimeout(stop, lingerMs)
      }
    },
    /** 立即断开并清空，不等待保留时间。 */
    stop,
    /** 一个交易对由推送收到的 K 线。推送不能保证 after 之后每一秒都完整时为 null，需要读取接口。 */
    getReceived(code: string, after: number) {
      if (!isLive || streamFrom === null || after < streamFrom || after <= state.now - activitySeconds) return null
      return received.get(code) ?? []
    },
    /** 最近 5 分钟的成交合计：推送已覆盖时直接计算，否则读取一次接口，之后由推送接着累计。 */
    async loadActivity(code: string, signal: AbortSignal): Promise<MarketResult<Activity>> {
      const to = state.now
      const from = to - activitySeconds + 1
      const startedFrom = isLive ? streamFrom : null
      if (startedFrom === null || (startedFrom >= from && !earlier.has(code))) {
        const answer = await loadTrades(code, { from, to }, signal)
        if (answer.status !== 'ready') return answer
        // 读取期间推送断开或重新开始过，两段数据接不上，只用这一次的结果。
        if (startedFrom === null || startedFrom !== streamFrom) return { status: 'ready', data: sumTrades(answer.data, from) }
        earlier.set(code, answer.data)
      }
      return { status: 'ready', data: sumTrades(mergeSeconds<Trades>(earlier.get(code) ?? [], received.get(code) ?? []), from) }
    },
  }
}

export type MarketStore = ReturnType<typeof makeMarketStore>
