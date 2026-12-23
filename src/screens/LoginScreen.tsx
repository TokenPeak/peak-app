import { assets } from '../ui/assets.ts'
import { Lockup, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

const startLabel = '立即开始'

/** 未接入会员接口时的欢迎页，按下立即开始直接进入静态示例页面。 */
export function LoginScreen({ onStart }: { onStart: () => void }) {
  return (
    <Phone>
      <main className="login">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <Lockup />
        <h1>欢迎来到 Peak</h1>
        <button
          type="button"
          className="primary brand"
          aria-describedby="login-terms"
          onClick={onStart}
        >
          {startLabel}
        </button>
        {/* 两份协议的地址尚未确认，先按设计显示样式，不做成链接。 */}
        <p className="login-terms" id="login-terms">
          继续即表示你同意《<span>服务条款</span>》和《<span>隐私政策</span>》
        </p>
      </main>
    </Phone>
  )
}
