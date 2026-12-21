import { hasMemberContract, loadProfile, makeWalletApi } from './api/memberApi.ts'
import type { ApiConfig } from './api/apiConfig.ts'
import type { ProfileResult, WalletApi } from './api/memberApi.ts'

export type MemberState = ProfileResult | {
  status: 'outside' | 'unconfirmed' | 'signedOut' | 'missingLaunch' | 'loading' | 'timeout'
}

type TelegramApp = { platform?: unknown; initData?: unknown }

function getTelegramApp() {
  try {
    const host = window as Window & { Telegram?: { WebApp?: TelegramApp } }
    const app = host.Telegram?.WebApp
    const platform = typeof app?.platform === 'string' && app.platform.trim()
    return platform && platform !== 'unknown' ? app : null
  } catch {
    return null
  }
}

export function initialMemberState(contract: ApiConfig | null): MemberState {
  if (!getTelegramApp()) return { status: 'outside' }
  if (window.location.protocol !== 'https:' || !hasMemberContract(contract)) return { status: 'unconfirmed' }
  return { status: 'signedOut' }
}

export function makeMemberSession(contract: ApiConfig | null, update: (state: MemberState) => void) {
  let active: AbortController | undefined
  let walletApi: WalletApi | undefined
  let token: string | undefined
  let expiresAt: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function dispose() {
    clearTimeout(timer)
    token = undefined
    walletApi = undefined
    active?.abort()
    active = undefined
    expiresAt = undefined
  }

  function reset() {
    dispose()
    update(initialMemberState(contract))
  }

  function checkExpiry() {
    if (expiresAt === undefined) return
    clearTimeout(timer)
    const remaining = expiresAt - Date.now()
    if (remaining <= 0) {
      dispose()
      update({ status: 'expired' })
    } else {
      timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647))
    }
  }

  function getToken() {
    checkExpiry()
    return token
  }

  function unauthorized() {
    dispose()
    update({ status: 'unauthorized' })
  }

  async function login() {
    if (active || expiresAt !== undefined) return
    const initial = initialMemberState(contract)
    if (initial.status !== 'signedOut' || !contract) return update(initial)
    const controller = new AbortController()
    active = controller
    timer = setTimeout(() => {
      if (active !== controller) return
      dispose()
      update({ status: 'timeout' })
    }, 15_000)
    update({ status: 'loading' })
    try {
      const initData = getTelegramApp()?.initData
      if (typeof initData !== 'string' || !initData.trim()) return update({ status: 'missingLaunch' })
      const result = await loadProfile(contract, initData, controller.signal, (value) => {
        if (controller === active) token = value
      })
      if (active !== controller) return
      clearTimeout(timer)
      if (result.status === 'ready') {
        expiresAt = result.expiresAt
        walletApi = makeWalletApi(contract, getToken, controller.signal, unauthorized)
        checkExpiry()
        if (expiresAt === undefined) return
      }
      update(result)
    } catch {
      if (active === controller) update({ status: 'error' })
    } finally {
      if (active === controller && expiresAt === undefined) dispose()
    }
  }

  return { login, reset, checkExpiry, dispose, getWalletApi: () => walletApi }
}
