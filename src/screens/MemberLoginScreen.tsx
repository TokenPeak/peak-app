import { useState } from 'react'
import type { ApiConfig } from '../api/apiConfig.ts'
import type { MemberSession, MemberState } from '../memberSession.ts'
import { getLoginMethodOrder, isWalletBrowser, loginMethodLabels, loginNotice } from '../loginMethods.ts'
import type { LoginMethod } from '../loginMethods.ts'
import { getTelegramApp } from '../telegram.ts'
import { assets } from '../ui/assets.ts'
import { Loading, Lockup, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'
import { MemberAuthScreen } from './MemberAuthScreen.tsx'

type LoginStatus = Exclude<MemberState['status'], 'ready'>

/** 会员服务接入后的欢迎页：保留原欢迎页构图，只增加三种登录入口。 */
export function MemberLoginScreen({ status, session, config, onStart, onAuthenticated }: {
  status: LoginStatus
  session: MemberSession
  config: ApiConfig | null
  onStart: () => void
  onAuthenticated: () => void
}) {
  const [method, setMethod] = useState<LoginMethod | null>(null)
  const isTelegram = typeof window !== 'undefined' && !!getTelegramApp()
  const methodOrder = getLoginMethodOrder({ isTelegram, inWalletBrowser: isWalletBrowser() })
  const isBusy = status === 'loading'

  if (method) {
    return (
      <MemberAuthScreen
        status={status}
        session={session}
        config={config}
        method={method}
        onMethodChange={setMethod}
        onBack={() => {
          session.reset()
          setMethod(null)
        }}
        onAuthenticated={onAuthenticated}
      />
    )
  }

  return (
    <Phone>
      <main className="login member-welcome">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <Lockup />
        <h1>欢迎来到 Peak</h1>
        <p className="login-notice" role="status" aria-atomic="true">{loginNotice(status)}</p>
        <span className="sr-only"><Loading>{isBusy ? '正在登录…' : ''}</Loading></span>
        <div className="login-entries" role="group" aria-label="登录方式">
          {methodOrder.map((value) => (
            <button
              key={value}
              type="button"
              className="login-entry"
              disabled={isBusy}
              onClick={() => setMethod(value)}
            >
              {loginMethodLabels[value]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="primary brand"
          disabled={isBusy}
          aria-describedby="login-terms"
          onClick={onStart}
        >
          立即开始
        </button>
        <p className="login-terms" id="login-terms">
          继续即表示你同意《<span>服务条款</span>》和《<span>隐私政策</span>》
        </p>
      </main>
    </Phone>
  )
}
