import { useTonConnectUI } from '@tonconnect/ui-react'
import { useNav } from './nav.tsx'
import { getWalletNetworkState, targetNetwork, useWalletNetwork } from './network.ts'
import { confirmNative } from './telegram.ts'

const prompt = {
  title: '需要连接钱包',
  message: '下单和使用钱包功能前，需要授权连接你的 TON 钱包。连接只提供钱包地址，不会转账。',
  action: '连接钱包',
}

/**
 * 下单和钱包功能的入口：已连接目标网络的钱包时直接执行；否则先弹出原生提示，同意后打开钱包列表和连接页。
 * 连接成功后连接页自动返回，由用户再次点按；网络不符或配置无效时由连接页说明，不打开钱包列表。
 */
export function useWalletPrompt() {
  const { push } = useNav()
  const network = useWalletNetwork()
  const [ui] = useTonConnectUI()

  return async (action: () => void) => {
    if (network.status === 'connected') return action()
    if (!(await confirmNative(prompt))) return
    // 提示打开期间，上次的钱包会话可能刚恢复完成。
    if (getWalletNetworkState(targetNetwork, ui.account, null).status === 'connected') return action()
    // 普通连接不带上次钱包登录的验证请求。
    ui.setConnectRequestParameters(null)
    if (network.status === 'disconnected') void ui.openModal()
    push({ kind: 'connect' })
  }
}
