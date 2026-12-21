import { WalletWrongNetworkError } from '@tonconnect/ui-react'
import type { TonConnectUI } from '@tonconnect/ui-react'
import type { WalletApi } from './api/memberApi.ts'
import { getBinding } from './tonProof.ts'
import type { Binding, Challenge, WalletRole, Wallets } from './tonProof.ts'

export type WalletView = {
  status: 'signedOut' | 'unconfigured' | 'idle' | 'loading' | 'ready' | 'error' | 'preparing'
    | 'connecting' | 'confirm' | 'submitting' | 'unknown' | 'saved' | 'invalidProof' | 'expiredProof'
    | 'sameWallet' | 'wrongNetwork' | 'badAddress' | 'domainRejected' | 'cancelled' | 'disconnecting'
  wallets: Wallets | null
  role: WalletRole
  address?: string
}

export type WalletProps = {
  view: WalletView
  network: 'mainnet' | 'testnet' | undefined
  connected: boolean
  canBind: boolean
  onRefresh: () => void
  onStart: (role: WalletRole) => void
  onConnect: () => void
  onDisconnect: () => void
  onConfirm: () => void
  onCancel: () => void
}

export function makeWalletFlow(api: WalletApi | undefined, ui: TonConnectUI | null, update: (view: WalletView) => void) {
  const config = api?.config
  const canBind = !!(ui && config?.domain && config.walletFields && config.payloadField)
  let view: WalletView = {
    status: !api ? 'signedOut' : config?.walletFields ? 'idle' : 'unconfigured',
    role: 'payment', wallets: null,
  }
  let active: AbortController | undefined
  let challenge: Challenge | undefined
  let proof: Binding | undefined
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  const used = new Set<string>()

  function publish(status: WalletView['status'], address?: string) {
    view = { role: view.role, wallets: view.wallets, status, address }
    update(view)
  }

  function clearProof() {
    clearTimeout(expiryTimer)
    proof = undefined
    if (challenge) {
      challenge = undefined
      ui?.setConnectRequestParameters(null)
      if (ui?.modalState.status === 'opened') ui.closeModal()
    }
  }

  function stop() {
    active?.abort()
    active = undefined
    clearProof()
  }

  async function refresh() {
    if (!api || api.lifetime.aborted || !config?.walletFields || active
      || !['idle', 'ready', 'unknown', 'saved', 'error'].includes(view.status)) return
    const pending = view.status === 'unknown' ? view.address : undefined
    const controller = new AbortController()
    active = controller
    view = { ...view, wallets: null }
    publish('loading')
    const wallets = await api.wallets(controller.signal)
    if (controller.signal.aborted || api.lifetime.aborted) return
    active = undefined
    view = { ...view, wallets }
    if (pending) {
      const matched = wallets?.[view.role]?.toLowerCase() === pending.toLowerCase()
      publish(matched ? 'saved' : 'unknown', pending)
    } else {
      publish(wallets ? 'ready' : 'error')
    }
  }

  function start(role: WalletRole) {
    if (!canBind || api?.lifetime.aborted || view.status !== 'ready' || !view.wallets || active
      || (role !== 'payment' && role !== 'receiving')
      || (role === 'receiving' && !view.wallets.payment)) return false
    view = { ...view, role }
    publish('ready')
    return true
  }

  function fail(status: WalletView['status']) {
    stop()
    publish(status)
  }

  function checkWallet(wallet: unknown) {
    if (!challenge || !config?.domain || !view.wallets) return
    const result = getBinding(wallet, {
      domain: config.domain, chain: config.chain, role: view.role, wallets: view.wallets, challenge,
    }, Date.now())
    if (result.status !== 'valid') return fail(result.status)
    if (proof && (proof.address !== result.binding.address || proof.publicKey !== result.binding.publicKey
      || proof.proof.signature !== result.binding.proof.signature || proof.proof.timestamp !== result.binding.proof.timestamp)) {
      return fail('invalidProof')
    }
    proof = result.binding
    return proof
  }

  function attach() {
    if (!api || !ui) return () => {}
    const off = ui.connector.onStatusChange((wallet) => {
      if (api.lifetime.aborted) return
      if (challenge && (view.status === 'connecting' || view.status === 'confirm')) {
        const binding = checkWallet(wallet)
        if (binding) {
          publish('confirm', binding.address)
          ui.setConnectRequestParameters(null)
        }
      } else {
        publish(view.status, view.address)
      }
    }, (error) => {
      if (challenge) fail(error instanceof WalletWrongNetworkError ? 'wrongNetwork' : 'invalidProof')
    })
    const offModal = ui.onModalStateChange((state) => {
      if (challenge && view.status === 'connecting' && state.status === 'closed'
        && state.closeReason === 'action-cancelled') fail('cancelled')
    })
    api.lifetime.addEventListener('abort', stop)
    return () => {
      off()
      offModal()
      api.lifetime.removeEventListener('abort', stop)
      stop()
    }
  }

  async function disconnect() {
    if (!ui?.connector.wallet || view.status !== 'ready' || active) return
    publish('disconnecting')
    try {
      await ui.disconnect()
      if (!api?.lifetime.aborted) publish('ready')
    } catch {
      if (!api?.lifetime.aborted) publish('error')
    }
  }

  async function connect() {
    if (!api || api.lifetime.aborted || !ui || ui.connector.wallet || !canBind || active
      || view.status !== 'ready' || !view.wallets || (view.role === 'receiving' && !view.wallets.payment)) return
    const controller = new AbortController()
    active = controller
    publish('preparing')
    const next = await api.challenge(controller.signal)
    if (controller.signal.aborted || api.lifetime.aborted) return
    if (!next || used.has(next.payload) || ui.connector.wallet) return fail('invalidProof')
    const remaining = next.expiresAt - Date.now()
    if (remaining <= 0) return fail('expiredProof')
    used.add(next.payload)
    challenge = next
    expiryTimer = setTimeout(() => fail('expiredProof'), remaining)
    publish('connecting')
    try {
      ui.setConnectRequestParameters({ state: 'ready', value: { tonProof: next.payload } })
      await ui.openModal()
    } catch {
      if (challenge === next) fail('error')
    }
  }

  async function confirm() {
    if (!api || api.lifetime.aborted || !ui || !active || !proof || view.status !== 'confirm') return
    const binding = checkWallet(ui.connector.wallet)
    if (!binding || binding.address !== view.address) return
    const controller = active
    clearProof()
    publish('submitting', binding.address)
    const result = await api.bind(view.role, binding, controller.signal)
    if (controller.signal.aborted || api.lifetime.aborted) return
    active = undefined
    view = { ...view, wallets: null }
    if (result === 'ok') publish('saved', binding.address)
    else if (result === 'unknown') publish('unknown', binding.address)
    else if (result === 'badAddress' || result === 'invalidProof' || result === 'domainRejected') publish(result)
    else publish('error')
  }

  function cancel() {
    if (view.status === 'submitting' || view.status === 'loading' || view.status === 'unknown') return
    stop()
    if (view.wallets) publish('ready')
    else if (api && !api.lifetime.aborted && config?.walletFields) {
      publish('idle')
      void refresh()
    }
  }

  return { initial: view, canBind, attach, refresh, start, connect, disconnect, confirm, cancel }
}
