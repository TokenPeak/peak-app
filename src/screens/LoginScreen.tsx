import type { ReactNode } from 'react'
import { getLinks } from '../links.ts'
import { openLink } from '../telegram.ts'
import { assets } from '../ui/assets.ts'
import { Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'
import { translate, translateNodes } from '../language.ts'

/** 协议说明里的一个文件链接，与书名号保持在同一行。 */
function DocumentLink({ name, onClick }: { name: string; onClick: () => void }) {
  return <span>{translateNodes('login.documentName', { name: <button type="button" onClick={onClick}>{name}</button> })}</span>
}

/** 登录页外壳（Figma 175:6957）：插画、竖排标志和协议说明，中间放登录方式。 */
export function LoginFrame({ children }: { children: ReactNode }) {
  return (
    <Phone>
      <main className="login">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <h1 className="login-logo">
          <span className="sr-only">{translate('login.title')}</span>
          <Icon src={assets.logoMark} size={95.707} height={57.227} />
          <Icon src={assets.logoWord} size={150.222} height={45.333} />
        </h1>
        {children}
        <p className="login-terms" id="login-terms">
          {translateNodes('login.agreement', {
            terms: <DocumentLink name={translate('login.terms')} onClick={() => openLink(getLinks().terms)} />,
            privacy: <DocumentLink name={translate('common.privacyPolicy')} onClick={() => openLink(getLinks().privacy)} />,
          })}
        </p>
      </main>
    </Phone>
  )
}

/** 未接入会员接口时没有可用的登录方式，按下立即开始直接进入静态示例页面。 */
export function LoginScreen({ onStart }: { onStart: () => void }) {
  return (
    <LoginFrame>
      <button type="button" className="primary brand" aria-describedby="login-terms" onClick={onStart}>
        {translate('login.start')}
      </button>
    </LoginFrame>
  )
}
