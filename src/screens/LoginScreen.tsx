import { useState } from 'react'
import type { ReactNode } from 'react'
import { links } from '../links.ts'
import type { Doc } from '../links.ts'
import { assets } from '../ui/assets.ts'
import { DocSheet, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

/** 登录页外壳（Figma 175:6957）：插画、竖排标志和协议说明，中间放登录方式。 */
export function LoginFrame({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<Doc | null>(null)
  return (
    <Phone>
      <main className="login">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <h1 className="login-logo">
          <span className="sr-only">登录 Peak</span>
          <Icon src={assets.logoMark} size={95.707} height={57.227} />
          <Icon src={assets.logoWord} size={150.222} height={45.333} />
        </h1>
        {children}
        <p className="login-terms" id="login-terms">
          继续即表示你同意
          <span>《<button type="button" onClick={() => setDoc({ ...links.terms, title: '服务条款' })}>服务条款</button>》</span>和
          <span>《<button type="button" onClick={() => setDoc(links.privacy)}>隐私政策</button>》</span>
        </p>
      </main>
      {doc && <DocSheet doc={doc} onClose={() => setDoc(null)} />}
    </Phone>
  )
}

/** 未接入会员接口时没有可用的登录方式，按下立即开始直接进入静态示例页面。 */
export function LoginScreen({ onStart }: { onStart: () => void }) {
  return (
    <LoginFrame>
      <button type="button" className="primary brand" aria-describedby="login-terms" onClick={onStart}>
        立即开始
      </button>
    </LoginFrame>
  )
}
