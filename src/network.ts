import { useSyncExternalStore } from 'react'
import { CHAIN, WalletWrongNetworkError, useTonAddress, useTonWallet } from '@tonconnect/ui-react'
import type { TonConnectUI } from '@tonconnect/ui-react'
import type { TextKey } from './language.ts'
import { translate } from './language.ts'

export type TonNetwork = 'mainnet' | 'testnet'
export type WalletNetwork = TonNetwork | 'unknown'

/** 显示用的缩略地址；复制和提交仍用完整地址。 */
export function shortAddress(address: string) {
  if (address.length <= 12) return address
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export const networkLabel: Record<WalletNetwork, TextKey> = {
  mainnet: 'network.mainnet',
  testnet: 'network.testnet',
  unknown: 'network.unknown',
}

const networkChain: Record<TonNetwork, CHAIN> = {
  mainnet: CHAIN.MAINNET,
  testnet: CHAIN.TESTNET,
}

/** VITE_TON_NETWORK 只认 mainnet / testnet（忽略首尾空白，区分大小写）；缺失或其他值返回 null，不回退到任何网络。 */
export function parseNetwork(value: unknown): TonNetwork | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return text === 'mainnet' || text === 'testnet' ? text : null
}

/** 钱包返回的链 ID 不可信：只有严格等于 CHAIN.MAINNET / CHAIN.TESTNET 才算已知网络，不看地址前缀。 */
export function networkFromChain(chain: unknown): WalletNetwork {
  if (chain === CHAIN.MAINNET) return 'mainnet'
  if (chain === CHAIN.TESTNET) return 'testnet'
  return 'unknown'
}

export function toChain(network: TonNetwork): CHAIN {
  return networkChain[network]
}

/** 本次构建的目标网络，只来自 VITE_TON_NETWORK。Node 测试里没有 import.meta.env，结果同缺失配置。 */
export const targetNetwork = parseNetwork(import.meta.env?.VITE_TON_NETWORK)

export type WalletNetworkState =
  | { status: 'invalid-config' }
  | { status: 'disconnected'; target: TonNetwork }
  | { status: 'connected'; target: TonNetwork; address: string }
  | { status: 'mismatch'; target: TonNetwork; actual: WalletNetwork; isConnected: boolean }

/** 提示文案；可正常连接时返回 null。不替用户切换网络，只请用户在钱包里切换。 */
export function getNetworkNotice(state: WalletNetworkState): string | null {
  if (state.status === 'invalid-config') return translate('network.invalidConfig')
  if (state.status !== 'mismatch') return null
  const target = translate(networkLabel[state.target])
  const actual = state.actual === 'unknown' ? translate('network.unknownActual') : translate('network.actual', { network: translate(networkLabel[state.actual]) })
  const steps = state.isConnected
    ? translate('network.switchConnected', { network: target })
    : translate('network.switch', { network: target })
  const testnetHint = state.target === 'testnet' ? translate('network.testnetHint') : ''
  return translate('network.mismatch', { actual, target, steps, testnetHint })
}

// TonConnect 的 hooks 不提供连接错误：SDK 因网络不符拒绝连接或恢复会话时，记下钱包实际所在网络供页面提示。
let rejectedNetwork: WalletNetwork | null = null
const listeners = new Set<() => void>()

function setRejectedNetwork(network: WalletNetwork | null) {
  rejectedNetwork = network
  listeners.forEach((listener) => listener())
}

const readRejectedNetwork = () => rejectedNetwork

function subscribeRejection(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 在 TonConnect 恢复会话之前调用一次（main.tsx）。配置有效时限定连接网络：钱包网络不符或未知时，
 * SDK 在连接和恢复会话时都会断开并报 WalletWrongNetworkError；配置无效时不限定，由页面禁止连接。
 */
export function watchWalletNetwork(ui: TonConnectUI) {
  if (targetNetwork) ui.setConnectionNetwork(toChain(targetNetwork))
  ui.onStatusChange(
    (wallet) => {
      if (wallet) setRejectedNetwork(null)
    },
    (error) => {
      if (error instanceof WalletWrongNetworkError) setRejectedNetwork(networkFromChain(error.cause.actualChainId))
    },
  )
}

/**
 * 由目标网络、当前钱包（链 ID 与地址）和最近一次网络拒绝推出页面状态。
 * 只有链与目标一致的钱包才带地址；配置无效时一律不可连接。
 */
export function getWalletNetworkState(
  target: TonNetwork | null,
  wallet: { chain: unknown; address: string } | null,
  rejected: WalletNetwork | null,
): WalletNetworkState {
  if (!target) return { status: 'invalid-config' }
  if (wallet) {
    const actual = networkFromChain(wallet.chain)
    return actual === target
      ? { status: 'connected', target, address: wallet.address }
      : { status: 'mismatch', target, actual, isConnected: true }
  }
  if (rejected) return { status: 'mismatch', target, actual: rejected, isConnected: false }
  return { status: 'disconnected', target }
}

/** 页面读取钱包网络与地址的唯一入口：网络与目标不符时不返回地址。 */
export function useWalletNetwork(): WalletNetworkState {
  const wallet = useTonWallet()
  const address = useTonAddress()
  const rejected = useSyncExternalStore(subscribeRejection, readRejectedNetwork, readRejectedNetwork)
  return getWalletNetworkState(targetNetwork, wallet && { chain: wallet.account.chain, address }, rejected)
}
