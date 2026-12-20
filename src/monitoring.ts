import { routeName, screenFromHash, screenId } from './routes.ts'

// 只保留应用认可的路由，避免将 Telegram 启动数据或任意输入作为 hash 上报。
export function routeOnly<T extends string>({ type, url }: { type: T; url: string }) {
  if (type !== 'pageview' && type !== 'vital') return null

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.pathname !== '/' && parsed.pathname !== '/index.html') return null

  const screen = screenFromHash(parsed.hash)
  const route = parsed.hash === `#/${screenId(screen)}` ? `#/${routeName(screen)}` : ''
  return { type, url: `${parsed.origin}${parsed.pathname}${route}` }
}
