import { useSyncExternalStore } from 'react'
import { loadCurrencies, parseCurrency } from './api/ratesApi.ts'
import type { Currency } from './api/ratesApi.ts'
import { currentLanguage } from './language.ts'

// 行情接口的价格以美元计。这里保存用户选择的显示货币和它的汇率，换算和格式在 market.ts；只用于展示，不参与下单金额。

const storageKey = 'peak.currency'
/** 免密钥接口每个 IP 每分钟约 5 次，汇率变化慢，5 分钟更新一次；失败后从 1 分钟起逐次加倍，最长 16 分钟。 */
const refreshMs = 5 * 60_000
const retryMs = 60_000
/** 请求失败时，超过这么久的汇率不再使用，退回美元，直到重新取得汇率。 */
const maxAgeMs = 60 * 60_000

const usd: Currency = { code: 'usd', name: 'US Dollar', unit: '$', isFiat: true, rate: 1 }

type State = {
  /** 正在使用的货币，价格、符号和设置页都以它为准。选了其他货币但没有汇率时是美元。 */
  current: Currency
  /** 可选的货币；还没有取得时为 null。 */
  list: Currency[] | null
  status: 'idle' | 'loading' | 'failed'
}

let state: State = { current: usd, list: null, status: 'idle' }
/** 用户选择的货币代码。 */
let chosen = usd.code
/** 当前汇率取得的时间，和下一次更新的时间。 */
let loadedAt = 0
let refreshAt = 0
let failures = 0
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function setState(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

/** 记住选择和最近一次的汇率，下次打开时价格直接以这种货币显示，不先闪过美元。 */
function save() {
  try {
    if (chosen === usd.code) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, JSON.stringify({ ...state.current, time: loadedAt }))
  } catch {
    // WebView 禁用存储时只在当前页面生效。
  }
}

/** 到时间且页面可见时才请求；使用美元时不需要汇率，不请求。 */
function refreshIfDue() {
  clearTimeout(timer)
  if (chosen === usd.code || document.hidden) return
  if (Date.now() >= refreshAt) void refresh()
  else timer = setTimeout(refreshIfDue, refreshAt - Date.now())
}

async function refresh() {
  if (state.status === 'loading') return
  setState({ status: 'loading' })
  const list = await loadCurrencies(AbortSignal.timeout(10_000))
  if (list) {
    failures = 0
    loadedAt = Date.now()
    refreshAt = loadedAt + refreshMs
    setState({ list, status: 'idle', current: list.find(({ code }) => code === chosen) ?? usd })
    if (state.current.code === chosen) save()
  } else {
    refreshAt = Date.now() + retryMs * 2 ** Math.min(failures++, 4)
    setState({ status: 'failed', ...(Date.now() - loadedAt > maxAgeMs && { current: usd, list: null }) })
  }
  refreshIfDue()
}

/** 首次渲染前调用：恢复保存的货币和汇率，随后更新汇率。 */
export function startCurrency() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    const current = parseCurrency(saved)
    if (current) {
      chosen = current.code
      loadedAt = Number((saved as { time?: unknown }).time) || 0
      setState({ current })
    }
  } catch {
    // 存储不可用或内容损坏时使用美元。
  }
  document.addEventListener('visibilitychange', refreshIfDue)
  refreshIfDue()
}

/** 打开货币列表或点重试时调用：没有列表或汇率已过更新时间时请求。 */
export function requestCurrencies() {
  if (!state.list || Date.now() >= refreshAt) void refresh()
}

/** 切换货币并记住选择。与语言一样是设备偏好，退出登录后保留。 */
export function setCurrency(currency: Currency) {
  chosen = currency.code
  setState({ current: chosen === usd.code ? usd : currency })
  save()
  refreshIfDue()
}

export const currentCurrency = () => state.current
const currentState = () => state

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shell 调用一次，货币或汇率变化时所有页面随它重新渲染。 */
export function useCurrency() {
  return useSyncExternalStore(subscribe, currentCurrency, currentCurrency)
}

/** 货币列表和它的请求状态，供选择弹层使用。 */
export function useCurrencies() {
  return useSyncExternalStore(subscribe, currentState, currentState)
}

/** 货币在当前语言中的名称；系统不认识的代码（加密货币）用 CoinGecko 的英文名称。 */
export function getCurrencyName({ code, name }: Currency) {
  try {
    return new Intl.DisplayNames(currentLanguage(), { type: 'currency', fallback: 'none' }).of(code.toUpperCase()) ?? name
  } catch {
    return name
  }
}
