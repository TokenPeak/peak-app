// 会员接口、行情接口、TON Center 和 CoinGecko 共用的传输层：统一请求选项。Peak 自己的接口只认 ApiResult 信封，业务含义由各接口模块解释。

export type Envelope =
  | { status: 'ok'; code: number; data: unknown }
  | { status: 'unauthorized' | 'badRequest' | 'failed' }

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function hasText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

// AbortSignal.any 需要 iOS 17.4，旧版 WebView 用一个控制器得到同样的结果。
export function anySignal(...signals: AbortSignal[]) {
  const controller = new AbortController()
  for (const signal of signals) {
    if (signal.aborted) controller.abort(signal.reason)
    else signal.addEventListener('abort', () => controller.abort(signal.reason), { signal: controller.signal })
  }
  return controller.signal
}

function send(url: string, signal: AbortSignal, init: Pick<RequestInit, 'method' | 'headers' | 'body'> = {}) {
  return fetch(new Request(url, {
    ...init,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  }))
}

/** 没有信封的公开接口（TON Center、CoinGecko）：只接受 HTTP 200 的 JSON，失败或取消时为 null。 */
export async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  try {
    const response = await send(url, signal)
    signal.throwIfAborted()
    if (response.status !== 200 || response.redirected) return null
    const body: unknown = await response.json()
    signal.throwIfAborted()
    return body
  } catch {
    return null
  }
}

export async function fetchEnvelope(
  url: string, signal: AbortSignal, init: Pick<RequestInit, 'method' | 'headers' | 'body'> = {},
): Promise<Envelope> {
  try {
    const response = await send(url, signal, init)
    signal.throwIfAborted()
    if (response.status === 401) return { status: 'unauthorized' }
    if (response.status === 400) return { status: 'badRequest' }
    if (response.status !== 200 || response.redirected) return { status: 'failed' }
    const body: unknown = await response.json()
    signal.throwIfAborted()
    if (!isObject(body) || typeof body.message !== 'string'
      || typeof body.code !== 'number' || !Number.isInteger(body.code)) return { status: 'failed' }
    return { status: 'ok', code: body.code, data: body.data }
  } catch {
    return { status: 'failed' }
  }
}
