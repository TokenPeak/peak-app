import { isCurrentEnvironment } from './apiConfig.ts'
import type { ApiConfig } from './apiConfig.ts'
import { anySignal, fetchEnvelope, hasText, isObject } from './http.ts'
import type { TonLoginBinding } from '../tonProof.ts'
import type { Challenge } from '../tonProof.ts'

type FailureStatus =
  | 'unauthorized' | 'launchRejected' | 'unavailable' | 'invalidProof' | 'badAddress' | 'domainRejected'
  | 'challengeInvalid' | 'invalidCode' | 'badEmail' | 'disabled' | 'rateLimited' | 'incomplete' | 'expired' | 'error' | 'unknown'

type Operation =
  | { path: '/api/auth/telegram'; initData: string }
  | { path: '/api/auth/email/code'; email: string }
  | { path: '/api/auth/email/verify'; email: string; code: string }
  | { path: '/api/auth/ton/challenge'; network: 'mainnet' | 'testnet' }
  | { path: '/api/auth/ton/verify'; binding: TonLoginBinding; network: 'mainnet' | 'testnet' }
  | { path: '/api/auth/logout'; token: string }
  | { path: '/api/me'; token: string }
  | { path: '/api/ping' }

type Failure = { status: FailureStatus }
/** nickname 为空字符串表示会员没有昵称，例如 TON 登录的新会员。 */
export type LoginResult = { status: 'ready'; nickname: string; token: string; expiresAt: number } | Failure
export type CodeResult = { status: 'ok' } | Failure
export type ChallengeResult = { status: 'ok'; challenge: Challenge } | Failure
export type LogoutResult = 'ok' | 'unauthorized' | 'error'
export type MeResult = { status: 'ready'; nickname: string } | Failure

const unsafeError = /[^\x21-\x7e]/

function hasSafeToken(value: unknown): value is string {
  return typeof value === 'string' && !!value && !unsafeError.test(value)
}

export type MemberContract = ApiConfig & {
  profileFields: [string, string]
  expiryMs: (value: unknown) => number | null
}

export function hasMemberContract(config: ApiConfig | null): config is MemberContract {
  return !!config && isCurrentEnvironment(config) && !!config.profileFields
    && typeof config.expiryMs === 'function'
}

async function request(
  config: ApiConfig, operation: Operation, signal: AbortSignal,
): Promise<{ status: 'ok'; data: unknown } | Failure> {
  if (!isCurrentEnvironment(config) || signal.aborted) return { status: 'error' }
  const headers = new Headers()
  if ('token' in operation) headers.set('Authorization', 'Bearer ' + operation.token)
  let body: string | undefined
  let method: 'GET' | 'POST' = 'POST'
  if ('initData' in operation) body = JSON.stringify({ initData: operation.initData })
  else if ('email' in operation) body = JSON.stringify('code' in operation
    ? { email: operation.email, code: operation.code } : { email: operation.email })
  else if ('network' in operation) body = JSON.stringify('binding' in operation
    ? { ...operation.binding, network: operation.network } : { network: operation.network })
  else if (operation.path === '/api/ping' || operation.path === '/api/me') method = 'GET'
  if (body) headers.set('Content-Type', 'application/json')
  const result = await fetchEnvelope(config.origin + operation.path, signal, { method, headers, body })
  if (result.status === 'unauthorized') return { status: 'unauthorized' }
  // 服务端先校验邮箱格式，不合格时是 HTTP 400，不是 40132。
  if (result.status === 'badRequest' && operation.path === '/api/auth/email/code') return { status: 'badEmail' }
  if (result.status !== 'ok') return { status: 'error' }
  if (result.code === 0) return { status: 'ok', data: result.data }
  if (result.code === 40103) return { status: 'unauthorized' }
  if (result.code === 40110) return { status: 'disabled' }
  if (operation.path === '/api/auth/telegram') {
    if (result.code === 40102) return { status: 'launchRejected' }
    if (result.code === 40101 || result.code === 40104) return { status: 'unavailable' }
  }
  if (operation.path === '/api/auth/email/code') {
    if (result.code === 40104 || result.code === 40131) return { status: 'unavailable' }
    if (result.code === 40132) return { status: 'badEmail' }
  }
  if (operation.path === '/api/auth/email/verify') {
    if (result.code === 40130) return { status: 'invalidCode' }
    if (result.code === 40132) return { status: 'badEmail' }
    if (result.code === 40104 || result.code === 40131) return { status: 'unavailable' }
  }
  if (operation.path === '/api/auth/ton/challenge') {
    // 这里的 40108 是服务端网络与本应用不一致，此时还没有连接钱包。
    if (result.code === 40108 || result.code === 40104) return { status: 'unavailable' }
  }
  if (operation.path === '/api/auth/ton/verify') {
    if (result.code === 40105) return { status: 'invalidProof' }
    if (result.code === 40106) return { status: 'badAddress' }
    if (result.code === 40107) return { status: 'domainRejected' }
    if (result.code === 40108) return { status: 'challengeInvalid' }
    if (result.code === 40104) return { status: 'unavailable' }
  }
  if (result.code === 42901) return { status: 'rateLimited' }
  return { status: 'error' }
}

/** TON 登录的新会员没有昵称，服务端返回 null。字段缺失、不是文字或混入令牌时返回 undefined。 */
function parseNickname(data: Record<string, unknown>, key: string, token: string) {
  const nickname = data[key] === null ? '' : data[key]
  return typeof nickname === 'string' && !nickname.includes(token) ? nickname.trim() : undefined
}

function parseLogin(config: ApiConfig, data: unknown): LoginResult {
  if (!config.profileFields || !config.expiryMs || !isObject(data)) return { status: 'incomplete' }
  const token = data.token
  if (!hasSafeToken(token) || data.expiresAt == null) return { status: 'incomplete' }
  const expiresAt = config.expiryMs(data.expiresAt)
  if (expiresAt === null || !Number.isSafeInteger(expiresAt)) return { status: 'incomplete' }
  if (expiresAt <= Date.now()) return { status: 'expired' }
  const [idKey, nicknameKey] = config.profileFields
  if (!Object.hasOwn(data, idKey) || !Object.hasOwn(data, nicknameKey)) return { status: 'incomplete' }
  const id = data[idKey]
  const nickname = parseNickname(data, nicknameKey, token)
  if (!(hasText(id) || Number.isSafeInteger(id)) || nickname === undefined) return { status: 'incomplete' }
  return { status: 'ready', nickname, token, expiresAt }
}

async function login(config: ApiConfig, operation: Operation, signal: AbortSignal): Promise<LoginResult> {
  if (!hasMemberContract(config)) return { status: 'error' }
  const result = await request(config, operation, signal)
  if (result.status !== 'ok') return result
  return parseLogin(config, result.data)
}

export async function loginTelegram(config: ApiConfig, initData: string, signal: AbortSignal) {
  return login(config, { path: '/api/auth/telegram', initData }, signal)
}

export async function sendEmailCode(config: ApiConfig, email: string, signal: AbortSignal): Promise<CodeResult> {
  if (!hasMemberContract(config) || !hasText(email)) return { status: 'error' }
  const result = await request(config, { path: '/api/auth/email/code', email }, signal)
  return result.status === 'ok' ? { status: 'ok' } : result
}

export async function loginEmail(
  config: ApiConfig, email: string, code: string, signal: AbortSignal,
): Promise<LoginResult> {
  return login(config, { path: '/api/auth/email/verify', email, code }, signal)
}

export async function requestTonChallenge(
  config: ApiConfig, signal: AbortSignal,
): Promise<ChallengeResult> {
  if (!isCurrentEnvironment(config) || !config.domain || !config.payloadField || !config.expiryMs) {
    return { status: 'error' }
  }
  const result = await request(config, { path: '/api/auth/ton/challenge', network: config.network }, signal)
  if (result.status !== 'ok') return result
  const data = result.data
  const payload = config.payloadField === '$' ? data
    : isObject(data) && Object.hasOwn(data, config.payloadField) ? data[config.payloadField] : undefined
  const expiresAt = isObject(data) ? config.expiryMs(data.expiresAt) : null
  if (!hasText(payload) || !/^[A-Za-z0-9_+./=-]+$/.test(payload) || expiresAt == null
    || !Number.isSafeInteger(expiresAt)) return { status: 'incomplete' }
  const issuedAt = Date.now()
  if (expiresAt <= issuedAt) return { status: 'expired' }
  const bytes = new TextEncoder().encode(payload).length
  if (bytes > 128 || bytes + new TextEncoder().encode(config.domain).length > 222) {
    return { status: 'incomplete' }
  }
  return { status: 'ok', challenge: { payload, issuedAt, expiresAt } }
}

export async function loginTon(
  config: ApiConfig, binding: TonLoginBinding, signal: AbortSignal,
): Promise<LoginResult> {
  return login(config, { path: '/api/auth/ton/verify', binding, network: config.network }, signal)
}

export async function logout(config: ApiConfig, token: string, signal: AbortSignal): Promise<LogoutResult> {
  if (!isCurrentEnvironment(config) || !hasSafeToken(token)) return 'error'
  const result = await request(config, { path: '/api/auth/logout', token }, signal)
  if (result.status === 'ok') return 'ok'
  if (result.status === 'unauthorized') return 'unauthorized'
  return 'error'
}

/** 验证保存的令牌并读取当前昵称；无网络请求的失败不会清除已保存的会话。 */
export async function getMe(
  config: ApiConfig, token: string, signal: AbortSignal,
): Promise<MeResult> {
  if (!isCurrentEnvironment(config) || !hasSafeToken(token)) return { status: 'error' }
  const result = await request(config, { path: '/api/me', token }, signal)
  if (result.status !== 'ok') return result
  const data = result.data
  if (!config.profileFields || !isObject(data)) return { status: 'incomplete' }
  const nickname = parseNickname(data, config.profileFields[1], token)
  return nickname === undefined ? { status: 'incomplete' } : { status: 'ready', nickname }
}

/** 手动诊断 HTTP 服务，不检查数据库或登录状态。 */
export type Connection = 'unknown' | 'stable' | 'unstable' | 'poor'

/**
 * 到服务端的连接质量：0.8 秒内正常响应为稳定，3 秒内为不稳定，更慢、超时、断网或响应不正常为极差。没有配置服务时为未知。
 * ponytail: 固定分界，只看最近一次；首次请求含建立连接的时间，所以稳定的上限放宽到 0.8 秒。
 */
export async function ping(config: ApiConfig | null, signal: AbortSignal): Promise<Connection> {
  if (!config || !isCurrentEnvironment(config)) return 'unknown'
  const startedAt = performance.now()
  const result = await request(config, { path: '/api/ping' }, anySignal(signal, AbortSignal.timeout(5_000)))
  const elapsed = performance.now() - startedAt
  if (result.status !== 'ok' || result.data !== 'ok' || elapsed > 3_000) return 'poor'
  return elapsed > 800 ? 'unstable' : 'stable'
}
