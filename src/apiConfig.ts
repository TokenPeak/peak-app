import { CHAIN } from '@tonconnect/ui-react'

export type ApiConfig = {
  appOrigin: string
  origin: string
  network: 'mainnet' | 'testnet'
  chain: string
  domain: string | null
  expiryMs: ((value: unknown) => number | null) | null
  profileFields: [string, string] | null
  walletFields: [string, string] | null
  payloadField: string | null
}

const environments = {
  test: {
    appOrigin: 'https://app.tokenpeak.online',
    origin: 'https://api.tokenpeak.online',
    network: 'testnet',
    chain: CHAIN.TESTNET,
  },
  production: {
    appOrigin: 'https://app.tokenpeak.io',
    origin: '', // 生产 API 完整 HTTPS 源待核实。不能从测试地址推导。
    network: 'mainnet',
    chain: CHAIN.MAINNET,
  },
} as const

export function isCurrentEnvironment(config: ApiConfig) {
  return config.appOrigin === window.location.origin && !!config.origin
    && Object.values(environments).some((target) => target.appOrigin === config.appOrigin
      && target.origin === config.origin && target.network === config.network && target.chain === config.chain)
}

/**
 * 公开行情只需要已核准的接口源，不要求会员配置或固定页面来源，本地也可使用。
 * 已知的应用站点只能使用自己环境的接口，避免正式站点读取测试行情。
 */
export function parseMarketOrigin(origin: string | undefined, pageOrigin: string): string | null {
  const targets = Object.values(environments)
  if (!origin || !targets.some((target) => target.origin === origin)) return null
  return targets.some((target) => target.appOrigin === pageOrigin && target.origin !== origin) ? null : origin
}

function isField(value: string | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(value)
    && !(value in Object.prototype)
    && !/prototype|token|authorization|init_?data|signature|secret|password|expires_?at/i.test(value)
}

function parseFields(value: string | undefined): [string, string] | null {
  const fields = typeof value === 'string' ? value.split(',') : []
  const [first, second] = fields
  return fields.length === 2 && first !== second && isField(first) && isField(second) ? [first, second] : null
}

function getExpiryDecoder(format: string | undefined) {
  if (format !== 'unix-seconds' && format !== 'unix-milliseconds') return null
  return (value: unknown) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null
    const milliseconds = format === 'unix-seconds' ? value * 1000 : value
    return Number.isSafeInteger(milliseconds) ? milliseconds : null
  }
}

export function parseApiConfig(env: Record<string, string | undefined>, pageOrigin: string): ApiConfig | null {
  const name = env.VITE_PEAK_ENV
  if (name !== 'test' && name !== 'production') return null
  const target = environments[name]
  if (!target.origin.startsWith('https://') || env.VITE_API_ORIGIN !== target.origin
    || env.VITE_TON_NETWORK !== target.network || env.VITE_APP_URL !== target.appOrigin
    || pageOrigin !== target.appOrigin) return null

  const hostname = new URL(target.appOrigin).hostname
  const payload = env.VITE_PEAK_PAYLOAD_FIELD
  return {
    ...target,
    domain: env.VITE_TON_PROOF_DOMAIN === hostname ? hostname : null,
    expiryMs: getExpiryDecoder(env.VITE_PEAK_EXPIRY_FORMAT),
    profileFields: parseFields(env.VITE_PEAK_PROFILE_FIELDS),
    walletFields: parseFields(env.VITE_PEAK_WALLET_FIELDS),
    payloadField: env.VITE_TON_PUBLIC_CHALLENGE === 'true' && (payload === '$' || isField(payload)) ? payload : null,
  }
}

export const apiConfig = typeof window === 'undefined' ? null : parseApiConfig({
  VITE_PEAK_ENV: import.meta.env.VITE_PEAK_ENV,
  VITE_APP_URL: import.meta.env.VITE_APP_URL,
  VITE_TON_NETWORK: import.meta.env.VITE_TON_NETWORK,
  VITE_API_ORIGIN: import.meta.env.VITE_API_ORIGIN,
  VITE_TON_PROOF_DOMAIN: import.meta.env.VITE_TON_PROOF_DOMAIN,
  VITE_PEAK_EXPIRY_FORMAT: import.meta.env.VITE_PEAK_EXPIRY_FORMAT,
  VITE_PEAK_PROFILE_FIELDS: import.meta.env.VITE_PEAK_PROFILE_FIELDS,
  VITE_PEAK_WALLET_FIELDS: import.meta.env.VITE_PEAK_WALLET_FIELDS,
  VITE_PEAK_PAYLOAD_FIELD: import.meta.env.VITE_PEAK_PAYLOAD_FIELD,
  VITE_TON_PUBLIC_CHALLENGE: import.meta.env.VITE_TON_PUBLIC_CHALLENGE,
}, window.location.origin)

export const marketOrigin = typeof window === 'undefined' ? null
  : parseMarketOrigin(import.meta.env.VITE_API_ORIGIN, window.location.origin)
