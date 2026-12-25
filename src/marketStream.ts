import ReconnectingWebSocket from 'partysocket/ws'
import { isObject } from './api/http.ts'
import { parseStreamCandle } from './api/marketApi.ts'
import type { StreamCandle } from './api/marketApi.ts'

// 行情 WebSocket 的连接、心跳和订阅。公开只读，不发送身份或钱包信息；断线后由 partysocket 按退避时间重连。
// 只负责“推送是否可用”和逐条数据，断线时缺的数据由 marketStore.ts 用接口补齐。

/** 安静多久后询问一次；再过这么久仍没有任何回应就重新连接。订阅全部交易对时，实测最长约 2 秒没有消息。 */
const heartbeatMs = 5000

export type StreamHandlers = {
  /** 推送开始可用：全部交易对已订阅，并收到第一条数据。from 之后的每一秒都是完整的。 */
  onStart: (from: number) => void
  onCandle: (candle: StreamCandle) => void
  /** 断开，或安静太久。 */
  onStop: () => void
}

export type MarketStream = {
  setPairs: (codes: string[]) => void
  close: () => void
}

/** ponytail: 服务端每个连接最多订阅 100 个交易对，超过时拒绝订阅，应用继续轮询接口；交易对接近这个数时再分成几个连接。 */
export function openMarketStream(origin: string, { onStart, onCandle, onStop }: StreamHandlers): MarketStream {
  const url = origin.replace(/^http/, 'ws') + '/ws/market'
  let codes: string[] = []
  /** 服务端已确认的交易对。 */
  const confirmed = new Set<string>()
  let isLive = false
  let isPinged = false
  let heardAt = 0
  let socket = connect()

  function connect() {
    const next = new ReconnectingWebSocket(url, [], {
      minReconnectionDelay: 1000 + Math.random() * 1000,
      maxReconnectionDelay: 30_000,
      reconnectionDelayGrowFactor: 2,
      connectionTimeout: 5000,
      minUptime: 5000,
      maxEnqueuedMessages: 0,
    })
    next.addEventListener('open', () => {
      heardAt = Date.now()
      isPinged = false
      confirmed.clear()
      send('subscribe', codes)
    })
    next.addEventListener('message', ({ data }) => receive(data))
    // 被换掉的旧连接可能晚一步才报告关闭。
    next.addEventListener('close', () => {
      if (next === socket) stop()
    })
    return next
  }

  function send(op: 'subscribe' | 'unsubscribe', pairs: string[]) {
    if (pairs.length) socket.send(JSON.stringify({ op, pairs }))
  }

  function stop() {
    if (!isLive) return
    isLive = false
    onStop()
  }

  function receive(data: unknown) {
    heardAt = Date.now()
    isPinged = false
    let message: unknown
    try {
      message = JSON.parse(String(data))
    } catch {
      return
    }
    if (!isObject(message)) return
    if (message.type === 'subscribed' && Array.isArray(message.pairs)) message.pairs.forEach((code) => confirmed.add(code))
    if (message.type !== 'candle' || !codes.every((code) => confirmed.has(code))) return
    const candle = parseStreamCandle(message)
    if (!candle || !codes.includes(candle.code)) return
    if (!isLive) {
      isLive = true
      onStart(candle.time)
    }
    onCandle(candle)
  }

  /** partysocket 在退避等待时不能提前重连，因此换一个新的连接。 */
  function restart() {
    stop()
    socket.close()
    socket = connect()
  }

  function checkHeartbeat() {
    if (socket.readyState !== socket.OPEN || Date.now() - heardAt < heartbeatMs) return
    if (isPinged) return restart()
    isPinged = true
    stop()
    socket.send(JSON.stringify({ op: 'ping' }))
  }

  /** 手机切到后台时连接常被系统断开，回到前台不等退避时间。 */
  function wake() {
    if (document.visibilityState === 'hidden') return
    if (socket.readyState === socket.OPEN) checkHeartbeat()
    else restart()
  }

  const timer = setInterval(checkHeartbeat, heartbeatMs)
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('online', restart)

  return {
    /** 交易对列表变化时只增减有变化的部分；新增的确认之前，推送不算可用。 */
    setPairs(next) {
      const added = next.filter((code) => !codes.includes(code))
      const removed = codes.filter((code) => !next.includes(code))
      codes = next
      removed.forEach((code) => confirmed.delete(code))
      if (added.length) stop()
      if (socket.readyState !== socket.OPEN) return
      send('unsubscribe', removed)
      send('subscribe', added)
    },
    close() {
      isLive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', restart)
      socket.close()
    },
  }
}
