import { UserRejectsError, WalletWrongNetworkError, useTonConnectUI } from '@tonconnect/ui-react'
import type { TonConnectUI } from '@tonconnect/ui-react'
import { getNetworkNotice, getWalletNetworkState, networkFromChain, targetNetwork, useWalletNetwork } from './network.ts'
import { addBackHandler, alertNative, confirmNative } from './telegram.ts'
import { showToast } from './toast.ts'

const prompt = {
  title: '需要连接钱包',
  message: '下单和使用钱包功能前，需要授权连接你的 TON 钱包。连接只提供钱包地址，不会转账。',
  action: '连接钱包',
}

const explain = (message: string) => alertNative({ title: '暂不能使用这个钱包', message, action: '我已知晓' })

let stopListening = () => {}

/** 退出登录或登录过期后不再播报之前的连接结果，登录页有自己的钱包流程。 */
export function cancelWalletWait() {
  stopListening()
}

/**
 * 在当前页面打开钱包列表并请求授权，不跳转。只在用户点按连接按钮或同意提示后调用。
 * 结果只播报一次：成功、取消和失败用短提示，网络不符时用原生弹窗说明怎样切换。
 * 关掉钱包列表后仍等待结果：用户常在钱包里确认后、结果送达前就关掉它。
 */
export async function connectWallet(ui: TonConnectUI, target = targetNetwork) {
  if (!target) return explain(getNetworkNotice({ status: 'invalid-config' }) ?? '')
  stopListening()
  try {
    // 已连接但网络不符的钱包，要先断开才能重新选择。
    if (ui.connected) await ui.disconnect()
    // 普通连接不带上次钱包登录的验证请求。
    ui.setConnectRequestParameters(null)
    // 直接订阅 connector：ui.onStatusChange 不通知名单以外的钱包。
    stopListening = ui.connector.onStatusChange((wallet) => {
      if (!wallet) return
      stopListening()
      showToast('钱包已连接')
    }, (error) => {
      stopListening()
      ui.closeModal()
      if (error instanceof WalletWrongNetworkError) {
        explain(getNetworkNotice({ status: 'mismatch', target, actual: networkFromChain(error.cause.actualChainId), isConnected: false }) ?? '')
      } else showToast(error instanceof UserRejectsError ? '已取消连接钱包' : '钱包连接失败，请重试')
    })
    await ui.openModal()
    // 列表挂在页面之外，不随页面卸载。它打开时按 Telegram 顶栏返回只关闭它，留在当前页面。
    const removeBack = addBackHandler(() => ui.closeModal())
    const stopWatching = ui.onModalStateChange(({ status }) => {
      if (status !== 'closed') return
      stopWatching()
      removeBack()
    })
  } catch {
    stopListening()
    showToast('无法打开钱包连接，请重试')
  }
}

/**
 * 下单和钱包功能的入口：已连接目标网络的钱包时直接执行；否则先弹出原生提示，同意后在当前页面打开钱包列表。
 * 连接成功后留在原处，由用户再次点按；上次因网络不符被拒绝时，提示里说明怎样切换。
 */
export function useWalletPrompt() {
  const network = useWalletNetwork()
  const [ui] = useTonConnectUI()

  return async (action: () => void) => {
    if (network.status === 'connected') return action()
    const notice = getNetworkNotice(network)
    if (network.status !== 'invalid-config'
      && !(await confirmNative(notice ? { title: '钱包网络不符', message: notice, action: '重新连接' } : prompt))) return
    // 提示打开期间，上次的钱包会话可能刚恢复完成。
    if (getWalletNetworkState(targetNetwork, ui.account, null).status === 'connected') return action()
    await connectWallet(ui)
  }
}
