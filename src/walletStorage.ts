import { useIsConnectionRestored } from '@tonconnect/ui-react'
import type { IStorage, TonConnectUI } from '@tonconnect/ui-react'

/** TON Connect SDK 保存连接用的键。 */
const keyPrefix = 'ton-connect-storage_'
const connectionKey = `${keyPrefix}bridge-connection`

// 浏览器禁用存储时只在当前页面保留。
const memory = new Map<string, string>()

/**
 * 接入会员接口后 TON Connect 保存连接的地方：这个浏览器的 localStorage，内容是钱包地址和本应用与钱包通信的会话密钥，不能转账。
 * 刷新或重新打开后自动恢复，登录过期也保留，只有主动退出登录或在钱包里断开才清除（项目负责人 2026-12-25 的决定）。
 */
export const walletStorage: IStorage = {
  async getItem(key) {
    try {
      return localStorage.getItem(key) ?? memory.get(key) ?? null
    } catch {
      return memory.get(key) ?? null
    }
  },
  async setItem(key, value) {
    memory.set(key, value)
    try {
      localStorage.setItem(key, value)
    } catch {
      // 只留在内存里，刷新后需要重新连接。
    }
  },
  async removeItem(key) {
    memory.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {
      // 存储不可用时没有可清除的内容。
    }
  },
}

function hasStoredWallet() {
  try {
    return localStorage.getItem(connectionKey) !== null
  } catch {
    return false
  }
}

/** 上次的钱包连接正在恢复：要先等钱包名单下载，这时还不知道地址，页面显示占位而不是“连接钱包”。 */
export function useIsWalletRestoring() {
  const isDone = useIsConnectionRestored()
  return !isDone && hasStoredWallet()
}

/**
 * 断开钱包并立即清除保存的连接，不等钱包答复。连接还在恢复时也有效：SDK 在恢复途中会再读一次存储，读不到就放弃。
 * SDK 在 disconnect() 返回前已读完它需要的内容，所以先断开再清除。
 */
export async function dropWallet(ui: TonConnectUI) {
  const disconnected = ui.connector.wallet ? ui.disconnect() : undefined
  memory.clear()
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(keyPrefix)) localStorage.removeItem(key)
  } catch {
    // 存储不可用时没有可清除的内容。
  }
  await disconnected
}
