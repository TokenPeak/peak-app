import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { TonConnectUIContext, UserRejectsError, WalletWrongNetworkError } from '@tonconnect/ui-react'
import type { ApiConfig } from '../api/apiConfig.ts'
import type { MemberSession } from '../memberSession.ts'
import type { Challenge } from '../tonProof.ts'
import { getTonLogin } from '../tonProof.ts'
import { getTelegramApp } from '../telegram.ts'
import {
  getLoginMethodOrder, isWalletBrowser, loginMethodLabels, loginNotice,
} from '../loginMethods.ts'
import type { LoginMethod, LoginStatus } from '../loginMethods.ts'
import { assets } from '../ui/assets.ts'
import { Loading, NavBar, Phone } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'

type TonPhase = 'idle' | 'preparing' | 'connecting' | 'verifying'
type Busy = 'code' | 'email' | null

const loadingLabel = '正在登录…'

const methodCopy: Record<LoginMethod, string> = {
  email: '输入电子邮箱获取验证码，验证后即可登录；首次登录会自动创建账号。',
  telegram: '使用 Telegram 账号登录；首次登录会自动创建账号。',
  ton: '使用 TON Connect 验证钱包所有权；首次登录会自动创建账号，不需要绑定钱包。',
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

function sessionNotice(status: LoginStatus) {
  switch (status) {
    case 'expired':
    case 'unauthorized':
      return '登录已失效，请重新登录'
    case 'incomplete':
      return '无法确认登录结果，请重试'
    case 'unavailable':
      return '登录服务暂不可用，请稍后重试'
    case 'error':
      return '登录失败，请重试'
    default:
      return ''
  }
}

/** 注册 / 登录页：按欢迎页选择的入口显示对应表单，Telegram、TON Connect 和电子邮箱各自独立。 */
export function MemberAuthScreen({ status, session, config, method, onMethodChange, onBack, onAuthenticated }: {
  status: LoginStatus
  session: MemberSession
  config: ApiConfig | null
  method: LoginMethod
  onMethodChange: (method: LoginMethod) => void
  onBack: () => void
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
  const hint = method === 'telegram' && !isTelegram
    ? loginNotice('outside')
    : method === 'ton' && !isTonConfigured
      ? '当前环境未配置 TON Connect 登录'
      : ''
  const notice = message || hint || sessionNotice(status)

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
      ui?.closeModal()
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
    }, (error) => {
      if (!challengeRef.current || phaseRef.current !== 'connecting' || handledRef.current) return
      challengeRef.current = null
      ui.setConnectRequestParameters(null)
      updatePhase('idle')
      setMessage(
        error instanceof WalletWrongNetworkError
          ? proofNotice('wrongNetwork')
          : error instanceof UserRejectsError ? '已取消钱包登录' : '钱包连接失败，请重试',
      )
      void ui.closeModal()
    })
  }, [ui, submitTon, updatePhase])

  useEffect(() => {
    if (!ui) return
    return ui.onModalStateChange((state) => {
      if (state.status !== 'closed' || state.closeReason !== 'action-cancelled') return
      if (!challengeRef.current || phaseRef.current !== 'connecting' || handledRef.current) return
      challengeRef.current = null
      ui.setConnectRequestParameters(null)
      updatePhase('idle')
      setMessage('已取消钱包登录')
    })
  }, [ui, updatePhase])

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
    if (result?.status === 'ready') {
      authenticatedRef.current()
      return
    }
    const current = session.getState()
    if (current.status === 'ready') {
      authenticatedRef.current()
      return
    }
    const failure = result ? result.status : current.status
    setMessage(loginNotice(failure) || '登录失败，请重试')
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
    if (ui.connector.wallet && !handledRef.current) await submitTon(ui.connector.wallet, challenge)
  }

  function selectMethod(next: LoginMethod) {
    if (next === method || isBusy) return
    setMessage('')
    onMethodChange(next)
  }

  function handleBack() {
    challengeRef.current = null
    handledRef.current = false
    ui?.setConnectRequestParameters(null)
    ui?.closeModal()
    onBack()
  }

  return (
    <Phone>
      <main className="auth">
        <NavBar title="注册 / 登录" onBack={handleBack} />
        <div className="auth-body">
          <div className="auth-methods" role="group" aria-label="登录方式">
            {methodOrder.map((value) => (
              <button
                key={value}
                type="button"
                className="auth-method"
                aria-pressed={method === value}
                disabled={isBusy}
                onClick={() => selectMethod(value)}
              >
                {loginMethodLabels[value]}
              </button>
            ))}
          </div>
          <section className="auth-panel" aria-labelledby="auth-method-title">
            <h2 className="auth-title" id="auth-method-title">使用{loginMethodLabels[method]}</h2>
            <p className="auth-copy">{methodCopy[method]}</p>
            <p className="auth-notice" role="status" aria-atomic="true">{notice}</p>
            <span className="sr-only"><Loading>{isBusy ? loadingLabel : ''}</Loading></span>
            {method === 'email' && (
              <form className="login-email" onSubmit={(event) => void submitEmail(event)}>
                <label htmlFor="auth-email">电子邮箱</label>
                <div className="login-email-row">
                  <input
                    id="auth-email"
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
                    <label htmlFor="auth-code">验证码</label>
                    <input
                      id="auth-code"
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
                      aria-label="登录 / 注册"
                      aria-describedby="auth-terms"
                      aria-busy={busy === 'email' || status === 'loading'}
                    >
                      {busy === 'email' || status === 'loading' ? loadingLabel : '登录 / 注册'}
                    </button>
                  </>
                )}
              </form>
            )}
            {method === 'telegram' && (
              <button
                type="button"
                className="primary brand"
                disabled={isBusy || !isTelegram}
                aria-label="使用 Telegram 登录"
                aria-describedby="auth-terms"
                aria-busy={status === 'loading'}
                onClick={() => void startTelegram()}
              >
                {status !== 'loading' && <Icon src={assets.iconTelegramWhite} size={14.118} height={11.7} />}
                {status === 'loading' ? loadingLabel : '使用 Telegram 登录'}
              </button>
            )}
            {method === 'ton' && (
              <button
                type="button"
                className="primary brand"
                disabled={isBusy || !ui || !isTonConfigured}
                aria-label="使用 TON Connect 登录"
                aria-describedby="auth-terms"
                aria-busy={tonPhase !== 'idle'}
                onClick={() => void startTonLogin()}
              >
                {tonPhase === 'preparing' ? '准备钱包验证…' : tonPhase === 'connecting' ? '请在钱包中确认…'
                  : tonPhase === 'verifying' ? '正在验证钱包…' : '使用 TON Connect 登录'}
              </button>
            )}
          </section>
        </div>
        <p className="login-terms auth-terms" id="auth-terms">
          继续即表示你同意《<span>服务条款</span>》和《<span>隐私政策</span>》
        </p>
      </main>
    </Phone>
  )
}
