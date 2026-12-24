import { getMe, loginEmail, loginTelegram, loginTon, logout, requestTonChallenge, sendEmailCode } from './api/memberApi.ts'
import type { ChallengeResult, CodeResult, LoginResult, LogoutResult } from './api/memberApi.ts'
import { hasMemberContract } from './api/memberApi.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import { getTelegramApp } from './telegram.ts'
import type { TonLoginBinding } from './tonProof.ts'

const storageKey = 'peak.member'

const loginMethods = ['telegram', 'email', 'ton'] as const

/** “我的”页显示的会员资料。account 是登录用的邮箱地址或钱包名称，Telegram 登录时为空。 */
export type Member = { nickname: string; method: (typeof loginMethods)[number]; account: string }

type StoredMember = Member & { origin: string; token: string; expiresAt: number }

function browserStorage(): Storage | undefined {
  try {
    if (typeof window === 'undefined') return undefined
    return window.localStorage ?? undefined
  } catch {
    return undefined
  }
}

function readStoredMember(contract: ApiConfig): StoredMember | null {
  const store = browserStorage()
  if (!store) return null
  try {
    const raw = store.getItem(storageKey)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const { origin, token, nickname, method: storedMethod, account, expiresAt } = value as Record<string, unknown>
    if (origin !== contract.origin) return null
    if (typeof token !== 'string' || !token || /[^\x21-\x7e]/.test(token)) return null
    if (typeof nickname !== 'string' || nickname.includes(token)) return null
    // 旧版本保存的会话没有登录方式，重新登录一次。
    const method = loginMethods.find((name) => name === storedMethod)
    if (!method || typeof account !== 'string') return null
    if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null
    return { origin, token, nickname: nickname.trim(), method, account, expiresAt }
  } catch {
    return null
  }
}

function writeStoredMember(contract: ApiConfig, member: Omit<StoredMember, 'origin'>) {
  const store = browserStorage()
  if (!store) return
  try {
    store.setItem(storageKey, JSON.stringify({ origin: contract.origin, ...member }))
  } catch {
    // WebView 禁用存储时只在当前页面保持登录。
  }
}

function clearStoredMember() {
  const store = browserStorage()
  if (!store) return
  try {
    store.removeItem(storageKey)
  } catch {
    // 存储不可用时没有可清除的内容。
  }
}

export type MemberStatus =
  | 'signedOut' | 'loading' | 'expired' | 'unauthorized' | 'incomplete' | 'launchRejected'
  | 'unavailable' | 'invalidCode' | 'badEmail' | 'disabled' | 'rateLimited' | 'invalidProof' | 'badAddress'
  | 'domainRejected' | 'challengeInvalid' | 'unknown' | 'error' | 'missingLaunch' | 'outside' | 'unconfirmed'

export type MemberState =
  /** needsWallet：刚用邮箱或 Telegram 登录，进入首页后提示连接钱包。恢复的会话和 TON 登录没有这一项。 */
  | Member & { status: 'ready'; expiresAt: number; needsWallet?: true }
  | { status: Exclude<MemberStatus, 'ready'> }

export function initialMemberState(contract: ApiConfig | null): MemberState {
  return hasMemberContract(contract) ? { status: 'signedOut' } : { status: 'unconfirmed' }
}

export function makeMemberSession(contract: ApiConfig | null) {
  if (!hasMemberContract(contract)) {
    return {
      loginTelegram: async () => null, sendEmailCode: async () => ({ status: 'error' }) as CodeResult,
      loginEmail: async () => null, requestTonChallenge: async () => ({ status: 'error' }) as ChallengeResult,
      loginTon: async () => null, logout: async () => 'error' as LogoutResult,
      reset() {}, checkExpiry() {}, dispose() {},
      getState: () => initialMemberState(contract),
      mount(listener: (state: MemberState) => void) {
        listener(initialMemberState(contract))
        return () => {}
      },
    }
  }
  const memberContract = contract

  const storedMember = readStoredMember(memberContract)
  const listeners: Array<(state: MemberState) => void> = []
  let state: MemberState = storedMember
    ? {
        status: 'ready', nickname: storedMember.nickname, method: storedMember.method, account: storedMember.account,
        expiresAt: storedMember.expiresAt,
      }
    : initialMemberState(contract)
  let token: string | undefined = storedMember?.token
  let expiresAt: number | undefined = storedMember?.expiresAt
  let needsValidation = storedMember !== null
  let active: AbortController | undefined
  let loginTimer: ReturnType<typeof setTimeout> | undefined
  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  function update(next: MemberState) {
    state = next
    for (const listener of listeners) listener(state)
  }

  function clearLogin() {
    if (loginTimer !== undefined) clearTimeout(loginTimer)
    loginTimer = undefined
    active = undefined
  }

  function clearExpiry() {
    if (expiryTimer !== undefined) clearTimeout(expiryTimer)
    expiryTimer = undefined
  }

  function scheduleExpiry() {
    clearExpiry()
    if (expiresAt === undefined) return
    expiryTimer = setTimeout(checkExpiry, Math.max(0, expiresAt - Date.now()))
  }

  function dispose() {
    active?.abort()
    clearLogin()
    clearExpiry()
    token = undefined
    expiresAt = undefined
    clearStoredMember()
  }

  function checkExpiry() {
    if (expiresAt === undefined || Date.now() < expiresAt) return
    dispose()
    update({ status: 'expired' })
  }

  function reset() {
    dispose()
    update(initialMemberState(contract))
  }

  async function runLogin(method: Member['method'], account: string, fetcher: (signal: AbortSignal) => Promise<LoginResult>) {
    if (active || expiresAt !== undefined) return null
    const controller = new AbortController()
    active = controller
    loginTimer = setTimeout(() => controller.abort(), 10_000)
    update({ status: 'loading' })
    try {
      const result = await fetcher(controller.signal)
      if (active !== controller) return null
      if (result.status === 'ready') {
        token = result.token
        expiresAt = result.expiresAt
        const member = { nickname: result.nickname, method, account, expiresAt: result.expiresAt }
        writeStoredMember(memberContract, { token: result.token, ...member })
        scheduleExpiry()
        update({ status: 'ready', ...member, ...(method !== 'ton' && { needsWallet: true }) })
      } else {
        update({ status: result.status })
      }
      return result
    } catch {
      if (active === controller) update({ status: 'error' })
      return { status: 'error' } as LoginResult
    } finally {
      if (active === controller) clearLogin()
    }
  }

  async function validateStored() {
    if (!storedMember || !token || expiresAt === undefined || active) return
    const { method, account } = storedMember
    const currentToken = token
    const currentExpiresAt = expiresAt
    const controller = new AbortController()
    active = controller
    loginTimer = setTimeout(() => controller.abort(), 10_000)
    try {
      const result = await getMe(memberContract, currentToken, controller.signal)
      if (active !== controller || token !== currentToken) return
      if (result.status === 'ready') {
        const member = { nickname: result.nickname, method, account, expiresAt: currentExpiresAt }
        writeStoredMember(memberContract, { token: currentToken, ...member })
        update({ status: 'ready', ...member })
      } else if (result.status === 'unauthorized') {
        dispose()
        update({ status: 'unauthorized' })
      }
    } catch {
      // 网络失败时继续使用尚未过期的已保存会话，下次打开再验证。
    } finally {
      if (active === controller) clearLogin()
    }
  }

  async function loginTelegramNow() {
    const app = getTelegramApp()
    if (!app) {
      update({ status: 'outside' })
      return null
    }
    let initData: unknown
    try {
      initData = app.initData
    } catch {
      update({ status: 'error' })
      return null
    }
    if (typeof initData !== 'string' || !initData.trim()) {
      update({ status: 'missingLaunch' })
      return null
    }
    return runLogin('telegram', '', (signal) => loginTelegram(memberContract, initData, signal))
  }

  async function sendCode(email: string): Promise<CodeResult> {
    if (!hasMemberContract(contract)) return { status: 'error' }
    // 服务端要等邮件服务商返回，单次最长 20 秒；提前放弃会把已发出的验证码说成发送失败。
    return sendEmailCode(memberContract, email, AbortSignal.timeout(20_000))
  }

  async function emailLogin(email: string, code: string) {
    return runLogin('email', email, (signal) => loginEmail(memberContract, email, code, signal))
  }

  async function tonChallenge(): Promise<ChallengeResult> {
    if (!hasMemberContract(contract)) return { status: 'error' }
    return requestTonChallenge(memberContract, AbortSignal.timeout(10_000))
  }

  async function tonLogin(binding: TonLoginBinding, walletName: string) {
    return runLogin('ton', walletName, (signal) => loginTon(memberContract, binding, signal))
  }

  async function signOut(): Promise<LogoutResult> {
    if (!token) return 'unauthorized'
    if (active) {
      active.abort()
      clearLogin()
    }
    const controller = new AbortController()
    active = controller
    loginTimer = setTimeout(() => controller.abort(), 10_000)
    let result: LogoutResult
    try {
      result = await logout(memberContract, token, controller.signal)
    } catch {
      result = 'error'
    }
    if (active === controller) clearLogin()
    if (result === 'ok' || result === 'unauthorized') {
      dispose()
      update(initialMemberState(contract))
    }
    return result
  }

  return {
    loginTelegram: loginTelegramNow,
    sendEmailCode: sendCode,
    loginEmail: emailLogin,
    requestTonChallenge: tonChallenge,
    loginTon: tonLogin,
    logout: signOut,
    reset,
    checkExpiry,
    dispose,
    getState: () => state,
    mount(listener: (state: MemberState) => void) {
      listeners.push(listener)
      listener(state)
      if (expiresAt !== undefined) scheduleExpiry()
      if (needsValidation) {
        needsValidation = false
        void validateStored()
      }
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', checkExpiry)
      }
      return () => {
        const index = listeners.indexOf(listener)
        if (index >= 0) listeners.splice(index, 1)
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', checkExpiry)
        }
        if (listeners.length === 0) clearExpiry()
      }
    },
  }
}

export type MemberSession = ReturnType<typeof makeMemberSession>
