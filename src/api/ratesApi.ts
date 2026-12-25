import { fetchJson, hasText, isObject } from './http.ts'

/** 可选的显示货币：代码、英文名称和符号都来自 CoinGecko，rate 为 1 美元兑换多少这种货币。 */
export type Currency = { code: string; name: string; unit: string; isFiat: boolean; rate: number }

const url = 'https://api.coingecko.com/api/v3/exchange_rates'

/** 只接受能直接显示和换算的内容：接口返回和本机保存的记录都经过这里。 */
export function parseCurrency(value: unknown): Currency | null {
  if (!isObject(value)) return null
  const { code, name, unit, isFiat, rate } = value
  if (typeof code !== 'string' || !/^[a-z\d]{2,10}$/.test(code) || typeof isFiat !== 'boolean') return null
  if (!hasText(name) || name.length > 60 || !hasText(unit) || unit.length > 8) return null
  if (typeof rate !== 'number' || !(rate > 1e-12 && rate < 1e12)) return null
  return { code, name, unit, isFiat, rate }
}

/**
 * CoinGecko 能提供的全部货币（法币、加密货币和贵金属）。公开接口，不带密钥，也不发送任何用户数据。
 * 接口给出的是 1 BTC 的价格，除以美元的价格得到汇率。没有美元、没有可用内容或请求失败时返回 null。
 */
export async function loadCurrencies(signal: AbortSignal): Promise<Currency[] | null> {
  const body = await fetchJson(url, signal)
  if (!isObject(body) || !isObject(body.rates)) return null
  const { usd } = body.rates
  if (!isObject(usd) || typeof usd.value !== 'number') return null
  const base = usd.value
  const currencies = Object.entries(body.rates).map(([code, entry]) => (isObject(entry) ? parseCurrency({
    code, name: entry.name, unit: entry.unit, isFiat: entry.type === 'fiat', rate: Number(entry.value) / base,
  }) : null)).filter((currency) => currency !== null)
  return currencies.some(({ code }) => code === 'usd') ? currencies : null
}
