import { isCurrentEnvironment } from './apiConfig.ts'
import type { ApiConfig } from './apiConfig.ts'
import { anySignal, fetchEnvelope, hasText, isObject } from './http.ts'
import { isRawAddress } from '../tonProof.ts'
import type { Binding, Challenge, WalletRole, Wallets } from '../tonProof.ts'

type Operation =
  | { path: '/api/auth/telegram'; initData: string }
  | { path: '/api/me' | '/api/ton/wallets' | '/api/ton/proof-payload'; token: string }
  | { path: '/api/ton/payment-wallet' | '/api/ton/receiving-wallet'; token: string; binding: Binding }
  | { path: '/api/ping' }

type Failure = { status: 'unauthorized' | 'launchRejected' | 'unavailable' | 'invalidProof'
  | 'badAddress' | 'domainRejected' | 'error' | 'unknown' }
export type ProfileResult =
  | { status: 'ready'; nickname: string; expiresAt: number }
  | { status: 'incomplete' | 'expired' }
  | Failure

export function hasMemberContract(config: ApiConfig | null) {
  return !!config && isCurrentEnvironment(config) && !!config.profileFields
    && typeof config.expiryMs === 'function'
}

async function request(
  config: ApiConfig, operation: Operation, signal: AbortSignal,
): Promise<{ status: 'ok'; data: unknown } | Failure> {
  const isWrite = 'binding' in operation
  const failed = { status: isWrite ? 'unknown' : 'error' } as const
  if (!isCurrentEnvironment(config) || signal.aborted) {
    return { status: 'error' }
  }
  const headers = new Headers()
  if ('token' in operation) headers.set('Authorization', 'Bearer ' + operation.token)
  const data = 'initData' in operation ? { initData: operation.initData } : isWrite ? operation.binding : undefined
  if (data) headers.set('Content-Type', 'application/json')
  const result = await fetchEnvelope(config.origin + operation.path, signal, {
    method: data ? 'POST' : 'GET',
    headers,
    body: data && JSON.stringify(data),
  })
  if (result.status !== 'ok') return result.status === 'unauthorized' ? { status: 'unauthorized' } : failed
  if (result.code === 0) return { status: 'ok', data: result.data }
  if (result.code === 40103) return { status: 'unauthorized' }
  if (operation.path === '/api/auth/telegram') {
    if (result.code === 40102) return { status: 'launchRejected' }
    if (result.code === 40101 || result.code === 40104) return { status: 'unavailable' }
  }
  if (isWrite) {
    if (result.code === 40105) return { status: 'invalidProof' }
    if (result.code === 40106) return { status: 'badAddress' }
    if (result.code === 40107) return { status: 'domainRejected' }
  }
  return { status: 'error' }
}

/** 手动诊断 HTTP 服务，不检查数据库或登录状态。 */
export async function ping(config: ApiConfig | null, signal: AbortSignal) {
  if (!config || !isCurrentEnvironment(config)) return 'unconfirmed'
  const result = await request(config, { path: '/api/ping' }, anySignal(signal, AbortSignal.timeout(5_000)))
  return result.status === 'ok' && result.data === 'ok' ? 'responded' : 'error'
}

export async function loadProfile(
  config: ApiConfig, initData: string, signal: AbortSignal, acceptToken: (token: string) => void,
): Promise<ProfileResult> {
  if (!hasMemberContract(config) || !config.profileFields || !config.expiryMs || !hasText(initData)) {
    return { status: 'error' }
  }
  const login = await request(config, { path: '/api/auth/telegram', initData }, signal)
  if (login.status !== 'ok') return login
  const auth = login.data
  if (!isObject(auth) || typeof auth.token !== 'string' || !/^[!-~]+$/.test(auth.token)
    || auth.token.includes(initData) || auth.expiresAt == null) return { status: 'incomplete' }
  const expiresAt = config.expiryMs(auth.expiresAt)
  if (expiresAt === null || !Number.isSafeInteger(expiresAt)) return { status: 'incomplete' }
  if (expiresAt <= Date.now()) return { status: 'expired' }

  const profile = await request(config, { path: '/api/me', token: auth.token }, signal)
  if (profile.status !== 'ok') return profile
  if (expiresAt <= Date.now()) return { status: 'expired' }
  const me = profile.data
  if (!isObject(me) || me.token !== null || me.expiresAt !== 0) return { status: 'incomplete' }
  const [idKey, nicknameKey] = config.profileFields
  const id = me[idKey]
  const nickname = me[nicknameKey]
  if (!Object.hasOwn(me, idKey) || !Object.hasOwn(me, nicknameKey)
    || !(hasText(id) || Number.isSafeInteger(id)) || (Object.hasOwn(auth, idKey) && auth[idKey] !== id)
    || !hasText(nickname) || nickname.includes(initData) || nickname.includes(auth.token)) {
    return { status: 'incomplete' }
  }
  signal.throwIfAborted()
  acceptToken(auth.token)
  return { status: 'ready', nickname: nickname.trim(), expiresAt }
}

type WalletOperation = { path: '/api/ton/wallets' | '/api/ton/proof-payload' }
  | { path: '/api/ton/payment-wallet' | '/api/ton/receiving-wallet'; binding: Binding }

export function makeWalletApi(config: ApiConfig, getToken: () => string | undefined,
  lifetime: AbortSignal, unauthorized: () => void) {
  async function send(operation: WalletOperation, signal: AbortSignal) {
    const token = getToken()
    if (!token || lifetime.aborted) return { status: 'unauthorized' } as const
    const result = await request(config, { ...operation, token },
      anySignal(lifetime, signal, AbortSignal.timeout(15_000)))
    if (lifetime.aborted || !getToken()) return { status: 'binding' in operation ? 'unknown' : 'unauthorized' } as const
    if (result.status === 'unauthorized' && !lifetime.aborted) unauthorized()
    return result
  }

  async function wallets(signal: AbortSignal): Promise<Wallets | null> {
    if (!config.walletFields) return null
    const result = await send({ path: '/api/ton/wallets' }, signal)
    if (result.status !== 'ok' || !isObject(result.data)) return null
    const [paymentKey, receivingKey] = config.walletFields
    if (!Object.hasOwn(result.data, paymentKey) || !Object.hasOwn(result.data, receivingKey)) return null
    const payment = result.data[paymentKey]
    const receiving = result.data[receivingKey]
    if ((payment !== null && !isRawAddress(payment)) || (receiving !== null && !isRawAddress(receiving))) return null
    return { payment, receiving }
  }

  async function challenge(signal: AbortSignal): Promise<Challenge | null> {
    if (!config.domain || !config.payloadField || !config.walletFields) return null
    const issuedAt = Date.now()
    const result = await send({ path: '/api/ton/proof-payload' }, signal)
    if (result.status !== 'ok') return null
    const data = result.data
    const payload = config.payloadField === '$' ? data
      : isObject(data) && Object.hasOwn(data, config.payloadField) && data[config.payloadField]
    const token = getToken()
    if (!token || !hasText(payload) || payload.includes(token) || !/^[A-Za-z0-9_+./=-]+$/.test(payload)) return null
    const bytes = new TextEncoder().encode(payload).length
    if (bytes > 128 || bytes + new TextEncoder().encode(config.domain).length > 222) return null
    return { payload, issuedAt, expiresAt: issuedAt + 900_000 }
  }

  async function bind(role: WalletRole, binding: Binding, signal: AbortSignal) {
    if (!config.walletFields || !config.payloadField || !config.domain
      || (role !== 'payment' && role !== 'receiving')) return 'error'
    const path = role === 'payment' ? '/api/ton/payment-wallet' : '/api/ton/receiving-wallet'
    const result = await send({ path, binding }, signal)
    return result.status
  }

  return { wallets, challenge, bind, lifetime, config }
}

export type WalletApi = ReturnType<typeof makeWalletApi>
