import type { TonNetwork } from '../network.ts'
import { anySignal, fetchJson, isObject } from './http.ts'

// 已连接钱包的余额，只读，来自 TON 官方的 TON Center。请求只带钱包地址，不带身份或密钥。
const toncenterOrigin: Record<TonNetwork, string> = {
  mainnet: 'https://toncenter.com',
  testnet: 'https://testnet.toncenter.com',
}

// 主网 USD₮ 主合约（6 位小数），2026-12-22 用 TON Center jetton/masters 核对。测试网没有官方 USD₮。
const usdtMaster = '0:B113A994B5024A16719F69139328EB759596C38A25F59028B146FECDC3621DFE'

/** ton 以 nanoTON 计（9 位小数），usdt 以百万分之一 USD₮ 计（6 位小数）。 */
export type WalletBalances = { ton: bigint; usdt: bigint }

const isUnits = (value: unknown): value is string => typeof value === 'string' && /^\d{1,40}$/.test(value)

// 不带密钥时 TON Center 每秒只接受 1 次请求，超出返回 429。所有请求排队，间隔 1.1 秒。
let nextRequestAt = 0

async function getJson(url: string, signal: AbortSignal) {
  const wait = nextRequestAt - Date.now()
  nextRequestAt = Math.max(nextRequestAt, Date.now()) + 1100
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return signal.aborted ? null : fetchJson(url, anySignal(signal, AbortSignal.timeout(10_000)))
}

/**
 * 未使用过的地址余额为 0。响应不符合预期时返回 null，不用 0 代替。
 * 测试网只需要原生币余额，用 v2 直接读节点；v3 依赖索引服务，2026-12-25 测试网的 v3 全部返回 503。
 */
export async function loadWalletBalances(
  network: TonNetwork, address: string, signal: AbortSignal,
): Promise<WalletBalances | null> {
  const origin = toncenterOrigin[network]
  const owner = encodeURIComponent(address)
  if (network === 'testnet') {
    const answer = await getJson(`${origin}/api/v2/getAddressBalance?address=${owner}`, signal)
    return isObject(answer) && answer.ok === true && isUnits(answer.result) ? { ton: BigInt(answer.result), usdt: 0n } : null
  }

  const wallet = await getJson(`${origin}/api/v3/walletInformation?address=${owner}&use_v2=false`, signal)
  if (!isObject(wallet) || !isUnits(wallet.balance)) return null
  const ton = BigInt(wallet.balance)
  const master = encodeURIComponent(usdtMaster)
  const jettons = await getJson(`${origin}/api/v3/jetton/wallets?owner_address=${owner}&jetton_address=${master}&limit=1`, signal)
  const list: unknown[] | null = isObject(jettons) && Array.isArray(jettons.jetton_wallets) ? jettons.jetton_wallets : null
  if (!list || list.length > 1) return null
  const [usdt] = list
  if (usdt === undefined) return { ton, usdt: 0n }
  if (!isObject(usdt) || usdt.jetton !== usdtMaster || !isUnits(usdt.balance)) return null
  return { ton, usdt: BigInt(usdt.balance) }
}
