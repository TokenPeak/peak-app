// 会员接口与行情接口共用的传输层：统一请求选项，只认 ApiResult 信封。业务含义由各接口模块解释。

export type Envelope =
  | { status: 'ok'; code: number; data: unknown }
  | { status: 'unauthorized' | 'failed' }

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

export async function fetchEnvelope(
  url: string, signal: AbortSignal, init: Pick<RequestInit, 'method' | 'headers' | 'body'> = {},
): Promise<Envelope> {
  try {
    const response = await fetch(new Request(url, {
      ...init,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    }))
    signal.throwIfAborted()
    if (response.status === 401) return { status: 'unauthorized' }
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
