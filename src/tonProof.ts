import { CHAIN } from '@tonconnect/ui-react'

export type WalletRole = 'payment' | 'receiving'
export type Wallets = { payment: string | null; receiving: string | null }
export type Challenge = { payload: string; issuedAt: number; expiresAt: number }
export type Binding = {
  address: string
  publicKey: string
  proof: {
    timestamp: number
    domain: { lengthBytes: number; value: string }
    payload: string
    signature: string
  }
}

type Expected = { chain: string; domain: string; role: WalletRole; wallets: Wallets; challenge: Challenge }
type Result =
  | { status: 'valid'; binding: Binding }
  | { status: 'wrongNetwork' | 'invalidProof' | 'expiredProof' | 'sameWallet' }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isRawAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(0|-?[1-9]\d{0,9}):[\da-f]{64}$/i.test(value)) return false
  const workchain = Number(value.split(':')[0])
  return workchain >= -2_147_483_648 && workchain <= 2_147_483_647
}

// Ed25519 的 64 字节按标准 Base64 编码，最后一个有效字符只有高两位可用。
function isSignature(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9+/]{85}[AQgw]==$/.test(value)
}

/** 仅检查本次连接和请求字段。公钥归属、签名、域名白名单和一次性使用由服务端校验。 */
export function getBinding(wallet: unknown, expected: Expected, now: number): Result {
  if (!isObject(wallet) || !isObject(wallet.account)) return { status: 'invalidProof' }
  const { address, publicKey, chain } = wallet.account
  if ((chain !== CHAIN.MAINNET && chain !== CHAIN.TESTNET) || chain !== expected.chain) {
    return { status: 'wrongNetwork' }
  }
  if (!isRawAddress(address) || typeof publicKey !== 'string' || !/^[\da-f]{64}$/i.test(publicKey)) {
    return { status: 'invalidProof' }
  }
  if (expected.role === 'receiving') {
    const { payment } = expected.wallets
    if (!isRawAddress(payment)) return { status: 'invalidProof' }
    if (payment.toLowerCase() === address.toLowerCase()) return { status: 'sameWallet' }
  } else if (expected.wallets.receiving?.toLowerCase() === address.toLowerCase()) {
    return { status: 'sameWallet' }
  }

  const item = isObject(wallet.connectItems) && wallet.connectItems.tonProof
  if (!isObject(item) || item.name !== 'ton_proof' || 'error' in item || !isObject(item.proof)) {
    return { status: 'invalidProof' }
  }
  const { payload, timestamp, signature, domain } = item.proof
  const { challenge } = expected
  if (typeof payload !== 'string' || !payload.trim() || payload !== challenge.payload
    || !isSignature(signature) || typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp)
    || !isObject(domain) || domain.value !== expected.domain || !expected.domain || /[\s/:?#@\\]/.test(expected.domain)) {
    return { status: 'invalidProof' }
  }
  const lengthBytes = new TextEncoder().encode(expected.domain).length
  if (domain.lengthBytes !== lengthBytes) return { status: 'invalidProof' }

  // 钱包时间精确到秒，挑战和本地时钟使用毫秒。
  if (![now, challenge.issuedAt, challenge.expiresAt].every(Number.isSafeInteger)
    || now < challenge.issuedAt || now >= challenge.expiresAt
    || timestamp < Math.floor(challenge.issuedAt / 1000) || timestamp > Math.floor(now / 1000)) {
    return { status: 'expiredProof' }
  }
  return {
    status: 'valid',
    binding: {
      address,
      publicKey,
      proof: { timestamp, domain: { lengthBytes, value: expected.domain }, payload, signature },
    },
  }
}
