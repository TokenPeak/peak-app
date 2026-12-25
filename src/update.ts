import type { TonConnectUI } from '@tonconnect/ui-react'
import { fetchJson, hasText, isObject } from './api/http.ts'
import { confirmNative } from './telegram.ts'
import { translate } from './language.ts'

// 构建时写入的版本，与同一次构建的 version.json 相同；本站部署新版本后两者不同。
declare const peakVersion: string

const checkMs = 60_000
/** 部署切换的几秒里 version.json 可能先于首页更新，这时刷新会拿到旧首页和已删除的脚本。发现新版本后等这么久再确认一次。 */
const settleMs = 20_000

/**
 * 在当前页面换上新版本。不用 reload()：部分 WebView 重新加载时会向各服务器重新确认每个脚本，telegram.org 较慢时应用会先按普通浏览器启动。
 * 换一个查询参数打开同一页，首页取新的，Telegram 脚本仍用缓存；登录和 # 后的页面都保留。
 */
function openLatest() {
  const url = new URL(window.location.href)
  url.searchParams.set('v', Date.now().toString(36))
  window.location.replace(url)
}

/**
 * 页面开着时发现新部署的版本，用原生弹窗问用户是否刷新。每分钟和回到页面时各检查一次，只在页面可见时请求。
 * 选择暂不更新后，同一版本不再提示；之后又有新版本时再问。有弹层、钱包列表或进行中的操作时先不打断，下次检查再问。
 */
export function watchUpdates(ui: Pick<TonConnectUI, 'modalState'>, current = peakVersion) {
  let found = ''
  let declined = ''
  let isChecking = false

  const isInterruptible = () => document.visibilityState === 'visible' && ui.modalState.status !== 'opened'
    && !document.querySelector('dialog[open], button[aria-busy="true"]')

  const check = async () => {
    if (isChecking || !isInterruptible()) return
    isChecking = true
    const body = await fetchJson(`${window.location.origin}/version.json`, AbortSignal.timeout(10_000))
    const latest = isObject(body) && hasText(body.version) ? body.version : current
    if (latest !== current && latest !== found) {
      found = latest
      setTimeout(check, settleMs)
    } else if (latest !== current && latest !== declined && isInterruptible()) {
      const answer = await confirmNative({
        title: translate('update.title'),
        message: translate('update.message'),
        action: translate('update.accept'),
        cancel: translate('update.decline'),
      })
      if (answer) openLatest()
      // null 表示弹窗没能显示，下次再问。
      if (answer === false) declined = latest
    }
    isChecking = false
  }

  setInterval(check, checkMs)
  document.addEventListener('visibilitychange', check)
}
