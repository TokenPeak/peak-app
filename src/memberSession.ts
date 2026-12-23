import { loginEmail, loginTelegram, loginTon, logout, requestTonChallenge, sendEmailCode } from './api/memberApi.ts'
import type { ChallengeResult, CodeResult, LoginResult, LogoutResult } from './api/memberApi.ts'
import { hasMemberContract } from './api/memberApi.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import { getTelegramApp } from './telegram.ts'
import type { TonLoginBinding } from './tonProof.ts'

export type MemberStatus =
  | 'signedOut' | 'loading' | 'expired' | 'unauthorized' | 'incomplete' | 'launchRejected'
  | 'unavailable' | 'invalidCode' | 'badEmail' | 'rateLimited' | 'invalidProof' | 'badAddress'
  | 'domainRejected' | 'challengeInvalid' | 'unknown' | 'error' | 'missingLaunch' | 'outside' | 'unconfirmed'

export type MemberState =
  | { status: 'ready'; nickname: string; expiresAt: number }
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
      mount(listener: (state: MemberState) => void) {
        listener(initialMemberState(contract))
        return () => {}
      },
    }
  }
  const memberContract = contract

  const listeners: Array<(state: MemberState) => void> = []
  let state: MemberState = initialMemberState(contract)
  let token: string | undefined
  let expiresAt: number | undefined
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

  async function runLogin(fetcher: (signal: AbortSignal) => Promise<LoginResult>) {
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
        scheduleExpiry()
        update({ status: 'ready', nickname: result.nickname, expiresAt: result.expiresAt })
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
    return runLogin((signal) => loginTelegram(memberContract, initData, signal))
  }

  async function sendCode(email: string): Promise<CodeResult> {
    if (!hasMemberContract(contract)) return { status: 'error' }
    return sendEmailCode(memberContract, email, AbortSignal.timeout(10_000))
  }

  async function emailLogin(email: string, code: string) {
    return runLogin((signal) => loginEmail(memberContract, email, code, signal))
  }

  async function tonChallenge(): Promise<ChallengeResult> {
    if (!hasMemberContract(contract)) return { status: 'error' }
    return requestTonChallenge(memberContract, AbortSignal.timeout(10_000))
  }

  async function tonLogin(binding: TonLoginBinding) {
    return runLogin((signal) => loginTon(memberContract, binding, signal))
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
    mount(listener: (state: MemberState) => void) {
      listeners.push(listener)
      listener(state)
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', checkExpiry)
        document.addEventListener('freeze', dispose)
      }
      if (typeof window !== 'undefined') window.addEventListener('pagehide', dispose)
      return () => {
        const index = listeners.indexOf(listener)
        if (index >= 0) listeners.splice(index, 1)
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', checkExpiry)
          document.removeEventListener('freeze', dispose)
        }
        if (typeof window !== 'undefined') window.removeEventListener('pagehide', dispose)
        if (listeners.length === 0) dispose()
      }
    },
  }
}

export type MemberSession = ReturnType<typeof makeMemberSession>
