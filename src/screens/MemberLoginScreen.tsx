import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { TonConnectUIContext } from '@tonconnect/ui-react'
import type { ApiConfig } from '../api/apiConfig.ts'
import type { MemberSession, MemberState } from '../memberSession.ts'
import type { Challenge } from '../tonProof.ts'
import { getTonLogin } from '../tonProof.ts'
import { getTelegramApp } from '../telegram.ts'
import { getLoginMethodOrder, isWalletBrowser } from '../loginMethods.ts'
import { assets } from '../ui/assets.ts'
import { Loading, Lockup, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

type LoginStatus = Exclude<MemberState['status'], 'ready'>
type TonPhase = 'idle' | 'preparing' | 'connecting' | 'verifying'
type Busy = 'code' | 'email' | null

const loadingLabel = '正在登录…'

function loginNotice(status: LoginStatus) {
  switch (status) {
    case 'signedOut':
    case 'loading':
      return ''
    case 'outside':
      return '请在 Telegram 小程序内使用 Telegram 登录'
    case 'missingLaunch':
    case 'launchRejected':
      return '登录信息无效或已过期，请重新打开小程序'
    case 'expired':
    case 'unauthorized':
      return '登录已失效，请重新登录'
    case 'incomplete':
      return '无法确认登录结果，请重试'
    case 'unavailable':
      return '登录服务暂不可用，请稍后重试'
    case 'invalidCode':
      return '验证码错误或已失效，请重新获取'
    case 'badEmail':
      return '邮箱格式不正确'
    case 'rateLimited':
      return '操作过于频繁，请稍后再试'
    case 'invalidProof':
    case 'badAddress':
    case 'domainRejected':
    case 'challengeInvalid':
      return '钱包验证未通过，请重新连接钱包'
    default:
      return '登录失败，请重试'
  }
}

function proofNotice(status: 'wrongNetwork' | 'invalidProof' | 'expiredProof') {
  switch (status) {
    case 'wrongNetwork':
      return '请在 TON 钱包中切换到当前网络后重试'
    case 'expiredProof':
      return '钱包验证已过期，请重新连接钱包'
    default:
      return '钱包验证信息无效，请重新连接钱包'
  }
}

/** 会员服务接入后的登录页：Email、Telegram 和 TON Connect 各自登录并创建或进入会员。 */
export function MemberLoginScreen({ status, session, config, onStart, onAuthenticated }: {
  status: LoginStatus
  session: MemberSession
  config: ApiConfig | null
  onStart: () => void
  onAuthenticated: () => void
}) {
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [tonPhase, setTonPhase] = useState<TonPhase>('idle')
  const phaseRef = useRef<TonPhase>('idle')
  const challengeRef = useRef<Challenge | null>(null)
  const handledRef = useRef(false)
  const ui = useContext(TonConnectUIContext)
  const authenticatedRef = useRef(onAuthenticated)
  const isTelegram = typeof window !== 'undefined' && !!getTelegramApp()
  const methodOrder = getLoginMethodOrder({ isTelegram, inWalletBrowser: isWalletBrowser() })
  const isTonConfigured = !!config?.domain && !!config.payloadField
  const isBusy = status === 'loading' || busy !== null || tonPhase !== 'idle'

  const updatePhase = useCallback((next: TonPhase) => {
    phaseRef.current = next
    setTonPhase(next)
  }, [])

  const submitTon = useCallback(async (wallet: unknown, challenge: Challenge) => {
    if (!config?.domain || handledRef.current) return
    const proof = getTonLogin(wallet, { chain: config.chain, domain: config.domain, challenge }, Date.now())
    if (proof.status !== 'valid') {
      handledRef.current = false
      challengeRef.current = null
      ui?.setConnectRequestParameters(null)
      updatePhase('idle')
      setMessage(proofNotice(proof.status))
      return
    }
    handledRef.current = true
    updatePhase('verifying')
    const result = await session.loginTon(proof.binding)
    if (result?.status === 'ready') {
      challengeRef.current = null
      ui?.setConnectRequestParameters(null)
      authenticatedRef.current()
      return
    }
    handledRef.current = false
    challengeRef.current = null
    ui?.setConnectRequestParameters(null)
    updatePhase('idle')
    const failure = result ? result.status : 'error'
    setMessage(loginNotice(failure) || '登录失败，请重试')
    try {
      await ui?.closeModal()
    } catch { /* 弹窗已经关闭 */ }
  }, [config, session, ui, updatePhase])

  useEffect(() => {
    if (!ui) return
    return ui.onStatusChange((wallet) => {
      const challenge = challengeRef.current
      if (!challenge || !wallet || phaseRef.current !== 'connecting' || handledRef.current) return
      void submitTon(wallet, challenge)
    })
  }, [ui, submitTon])

  useEffect(() => {
    authenticatedRef.current = onAuthenticated
  }, [onAuthenticated])

  useEffect(() => () => {
    challengeRef.current = null
    ui?.setConnectRequestParameters(null)
  }, [ui])

  async function startTelegram() {
    setMessage('')
    const result = await session.loginTelegram()
    if (result?.status === 'ready') authenticatedRef.current()
  }

  async function sendCode() {
    if (busy || isBusy) return
    if (!email.trim()) {
      setMessage('请输入邮箱')
      return
    }
    setMessage('')
    setBusy('code')
    const result = await session.sendEmailCode(email.trim())
    setBusy(null)
    if (result.status === 'ok') {
      setCodeSent(true)
      setMessage('验证码已发送，请查收邮件')
    } else {
      setMessage(loginNotice(result.status) || '发送失败，请重试')
    }
  }

  async function submitEmail(event: FormEvent) {
    event.preventDefault()
    if (busy || isBusy) return
    if (!email.trim()) {
      setMessage('请输入邮箱')
      return
    }
    if (!code.trim()) {
      setMessage('请输入验证码')
      return
    }
    setMessage('')
    setBusy('email')
    const result = await session.loginEmail(email.trim(), code.trim())
    setBusy(null)
    if (result?.status === 'ready') {
      authenticatedRef.current()
      return
    }
    const failure = result ? result.status : 'error'
    setMessage(loginNotice(failure) || '登录失败，请重试')
  }

  async function startTonLogin() {
    if (!ui || !config?.domain || !config.payloadField || isBusy) return
    setMessage('')
    updatePhase('preparing')
    const result = await session.requestTonChallenge()
    if (result.status !== 'ok') {
      updatePhase('idle')
      setMessage(loginNotice(result.status) || '无法发起钱包登录，请重试')
      return
    }
    const challenge = result.challenge
    challengeRef.current = challenge
    handledRef.current = false
    try {
      if (ui.connector.wallet) await ui.disconnect()
      ui.setConnectRequestParameters({ state: 'ready', value: { tonProof: challenge.payload } })
      updatePhase('connecting')
      await ui.openModal()
    } catch {
      challengeRef.current = null
      ui.setConnectRequestParameters(null)
      updatePhase('idle')
      setMessage('无法打开钱包连接，请重试')
      return
    }
    if (!challengeRef.current) return
    if (ui.connector.wallet) {
      if (!handledRef.current) await submitTon(ui.connector.wallet, challenge)
      return
    }
    if (phaseRef.current === 'connecting') {
      challengeRef.current = null
      ui.setConnectRequestParameters(null)
      updatePhase('idle')
      setMessage('已取消钱包登录')
    }
  }

  const notice = message || loginNotice(status)
  const loginMethods = {
    telegram: (
      <button
        key="telegram"
        type="button"
        className="primary brand"
        disabled={isBusy || !isTelegram}
        aria-label="使用 Telegram 登录"
        aria-busy={status === 'loading'}
        onClick={() => void startTelegram()}
      >
        {status !== 'loading' && <Icon src={assets.iconTelegramWhite} size={14.118} height={11.7} />}
        {status === 'loading' ? loadingLabel : 'Telegram 登录'}
      </button>
    ),
    ton: (
      <button
        key="ton"
        type="button"
        className="primary tint"
        disabled={isBusy || !isTonConfigured}
        aria-label="使用 TON 钱包登录"
        aria-busy={tonPhase !== 'idle'}
        onClick={() => void startTonLogin()}
      >
        {tonPhase === 'preparing' ? '准备钱包验证…' : tonPhase === 'connecting' ? '请在钱包中确认…'
          : tonPhase === 'verifying' ? '正在验证钱包…' : 'TON 钱包登录'}
      </button>
    ),
    email: (
      <form key="email" className="login-email" onSubmit={(event) => void submitEmail(event)}>
        <label htmlFor="login-email">邮箱</label>
        <div className="login-email-row">
          <input
            id="login-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            placeholder="you@example.com"
            disabled={isBusy}
            onChange={(event) => {
              setEmail(event.target.value)
              setCodeSent(false)
              setCode('')
            }}
          />
          <button
            type="button"
            className="login-code-button"
            disabled={isBusy || busy === 'code'}
            aria-label="向邮箱发送验证码"
            onClick={() => void sendCode()}
          >
            {busy === 'code' ? '发送中…' : codeSent ? '重新发送' : '获取验证码'}
          </button>
        </div>
        {codeSent && (
          <>
            <label htmlFor="login-code">验证码</label>
            <input
              id="login-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              placeholder="6 位验证码"
              disabled={isBusy}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
            <button
              type="submit"
              className="primary brand"
              disabled={isBusy || !code}
              aria-label="验证邮箱并登录"
              aria-busy={busy === 'email' || status === 'loading'}
            >
              {busy === 'email' || status === 'loading' ? loadingLabel : '邮箱登录'}
            </button>
          </>
        )}
      </form>
    ),
  }

  return (
    <Phone>
      <main className="login member-login">
        <div className="login-visual" aria-hidden="true">
          <Icon src={assets.loginVisual} size={390} />
          <Icon className="login-coin" src={assets.logoMark} size={176} height={105.236} />
        </div>
        <Lockup />
        <h1>欢迎来到 Peak</h1>
        <p className="login-tagline">——使用你喜欢的登录方式</p>
        <p className="login-notice" role="status" aria-atomic="true">{notice}</p>
        <span className="sr-only"><Loading>{isBusy ? loadingLabel : ''}</Loading></span>
        <div className="login-methods">
          {methodOrder.map((method) => loginMethods[method])}
        </div>
        <button
          type="button"
          className="login-skip"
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
