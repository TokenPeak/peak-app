import { useState } from 'react'
import { useTonConnectModal, useTonConnectUI } from '@tonconnect/ui-react'
import type { MemberState } from '../memberSession.ts'
import { getNetworkNotice } from '../network.ts'
import type { WalletNetworkState } from '../network.ts'
import { assets } from '../ui/assets.ts'
import { Loading, Lockup, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

type LoginStatus = Exclude<MemberState['status'], 'ready'>

const startLabel = '使用 Telegram 开始'
const loadingLabel = '正在登录…'

function loginNotice(status: LoginStatus, hasStarted: boolean) {
  switch (status) {
    case 'signedOut':
    case 'loading':
      return ''
    case 'outside':
      return hasStarted ? '请在 Telegram 小程序中打开 Peak' : ''
    case 'unconfirmed':
      return hasStarted ? '当前环境暂不支持 Telegram 登录' : ''
    case 'missingLaunch':
    case 'launchRejected':
      return '登录信息无效或已过期，请重新打开小程序'
    case 'expired':
    case 'unauthorized':
      return '登录已失效，请重新登录'
    case 'incomplete':
      return '无法确认个人资料，请重试'
    case 'timeout':
      return '登录超时，请重试'
    case 'unavailable':
      return '登录服务暂不可用，请稍后重试'
    default:
      return '登录失败，请重试'
  }
}

type LoginViewProps = {
  notice: string
  label: string
  busyLabel: string
  isBusy: boolean
  isDisabled?: boolean
  onStart: () => void
}

function LoginView({ notice, label, busyLabel, isBusy, isDisabled = false, onStart }: LoginViewProps) {
  return (
    <Phone>
      <main className="login">
        <Lockup />
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={299} />
          <Icon className="login-coin" src={assets.logoMark} size={63.512} height={37.977} />
        </div>
        <h1>欢迎来到 Peak</h1>
        <p className="login-notice" role="status" aria-atomic="true">{notice}</p>
        <span className="sr-only"><Loading>{isBusy ? busyLabel : ''}</Loading></span>
        <button
          type="button"
          className="primary brand"
          disabled={isBusy || isDisabled}
          aria-label={label}
          aria-describedby="login-terms"
          aria-busy={isBusy}
          onClick={onStart}
        >
          {isBusy ? busyLabel : label}
        </button>
        <p className="login-terms" id="login-terms">继续即表示你同意《服务条款》和《隐私政策》</p>
      </main>
    </Phone>
  )
}

/** 接入会员接口后的 Telegram 登录。 */
export function LoginScreen({ status, onLogin }: { status: LoginStatus; onLogin: () => void }) {
  const [hasStarted, setHasStarted] = useState(false)

  function startLogin() {
    setHasStarted(true)
    onLogin()
  }

  return (
    <LoginView
      notice={loginNotice(status, hasStarted)}
      label={startLabel}
      busyLabel={loadingLabel}
      isBusy={status === 'loading'}
      onStart={startLogin}
    />
  )
}

/**
 * 未接入会员接口时的登录：按钮打开 TON Connect 钱包列表，连接目标网络的钱包后由 App 进入页面。
 * 网络不符或配置无效时显示 network.ts 的提示，不替用户切换网络或重试。
 */
export function WalletLoginScreen({ network, isRestoring }: { network: WalletNetworkState; isRestoring: boolean }) {
  const { open } = useTonConnectModal()
  const [tonConnectUI] = useTonConnectUI()
  const mustDisconnect = network.status === 'mismatch' && network.isConnected

  function start() {
    // SDK 先清除本地会话再通知钱包；通知失败时页面也已回到未连接状态。
    if (mustDisconnect) tonConnectUI.disconnect().catch(() => {})
    else open()
  }

  return (
    <LoginView
      notice={getNetworkNotice(network) ?? ''}
      label={mustDisconnect ? '断开钱包' : '连接钱包'}
      busyLabel="正在恢复连接…"
      isBusy={isRestoring}
      isDisabled={network.status === 'invalid-config'}
      onStart={start}
    />
  )
}
