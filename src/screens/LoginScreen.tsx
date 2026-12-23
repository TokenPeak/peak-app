import { useState } from 'react'
import type { MemberState } from '../memberSession.ts'
import { assets } from '../ui/assets.ts'
import { Loading, Lockup, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

type LoginStatus = Exclude<MemberState['status'], 'ready'>

const startLabel = '立即开始'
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

/** Telegram 登录：接入会员接口时由服务端校验启动数据，未接入时只确认在 Telegram 内打开（App.tsx）。 */
export function LoginScreen({ status, onLogin }: { status: LoginStatus; onLogin: () => void }) {
  const [hasStarted, setHasStarted] = useState(false)
  const isBusy = status === 'loading'

  function startLogin() {
    setHasStarted(true)
    onLogin()
  }

  return (
    <Phone>
      <main className="login">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <Lockup />
        <h1>欢迎来到 Peak</h1>
        <p className="login-notice" role="status" aria-atomic="true">{loginNotice(status, hasStarted)}</p>
        <span className="sr-only"><Loading>{isBusy ? loadingLabel : ''}</Loading></span>
        <button
          type="button"
          className="primary brand"
          disabled={isBusy}
          aria-label={`${startLabel}，使用 Telegram 登录`}
          aria-describedby="login-terms"
          aria-busy={isBusy}
          onClick={startLogin}
        >
          {!isBusy && <Icon src={assets.iconTelegramWhite} size={14.118} height={11.7} />}
          {isBusy ? loadingLabel : startLabel}
        </button>
        {/* 两份协议的地址尚未确认，先按设计显示样式，不做成链接。 */}
        <p className="login-terms" id="login-terms">
          继续即表示你同意《<span>服务条款</span>》和《<span>隐私政策</span>》
        </p>
      </main>
    </Phone>
  )
}
