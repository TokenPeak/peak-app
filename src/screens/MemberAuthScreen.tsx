import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { TonConnectUIContext, UserRejectsError, WalletWrongNetworkError } from '@tonconnect/ui-react'
import type { Wallet, WalletInfo } from '@tonconnect/ui-react'
import type { ApiConfig } from '../api/apiConfig.ts'
import type { MemberSession, MemberState } from '../memberSession.ts'
import { networkLabel } from '../network.ts'
import { alertNative } from '../telegram.ts'
import { showToast } from '../toast.ts'
import type { Challenge } from '../tonProof.ts'
import { getTonLogin } from '../tonProof.ts'
import { assets } from '../ui/assets.ts'
import { Loading, Sheet } from '../ui/chrome.tsx'
import { Icon } from '../ui/Icon.tsx'
import { LoginFrame } from './LoginScreen.tsx'
import { cancelWalletWait } from '../walletPrompt.ts'
import { dropWallet } from '../walletStorage.ts'

type LoginStatus = Exclude<MemberState['status'], 'ready'>
type Step = 'idle' | 'sending' | 'email' | 'telegram' | 'preparing' | 'connecting' | 'verifying'

const codeLength = 6
/** 发出验证码后，多久可以重新发送。 */
const resendMs = 60_000
/** 邮件服务最多等 20 秒（memberSession.ts），进行中的提示留到结果替换它。 */
const mailProgressMs = 20_000

/** 邮箱登录的进度用短提示，其余写在按钮上方。 */
const mailProgress: Partial<Record<Step, string>> = {
  sending: '正在发送验证码…',
  email: '正在登录…',
}

const progress: Partial<Record<Step, string>> = {
  telegram: '正在登录…',
  preparing: '准备钱包验证…',
  connecting: '请在钱包中确认…',
  verifying: '正在验证钱包…',
}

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
    case 'disabled':
      return '账号已停用，无法登录'
    case 'unavailable':
      return '登录服务暂不可用，请稍后重试'
    case 'domainRejected': // 重新连接钱包也不会通过，需要服务端把本站域名加入允许名单。
      return '登录服务未允许本站域名，暂不能用钱包登录'
    case 'invalidCode':
      return '验证码错误或已失效，请重新获取'
    case 'badEmail':
      return '邮箱格式不正确'
    case 'rateLimited':
      return '操作过于频繁，请稍后再试'
    case 'invalidProof':
    case 'badAddress':
      return '钱包签名未通过验证，请重新连接钱包'
    case 'challengeInvalid':
      return '钱包验证已失效，请重新连接钱包'
    default:
      return '登录失败，请重试'
  }
}

/** 一次登录请求的结果说明；没有结果时按失败处理。 */
function resultNotice(status: MemberState['status'] = 'error') {
  return status === 'ready' ? '' : loginNotice(status) || '登录失败，请重试'
}

function proofNotice(status: 'wrongNetwork' | 'invalidProof' | 'expiredProof', network: ApiConfig['network'] = 'mainnet') {
  switch (status) {
    case 'wrongNetwork':
      return `钱包不在 TON ${networkLabel[network]}，请切换网络或换用支持${networkLabel[network]}的钱包后重试`
    case 'expiredProof':
      return '钱包验证已过期，请重新连接钱包'
    default:
      return '钱包验证信息无效，请重新连接钱包'
  }
}

/** 邮箱只露出前两位和域名，例如 sa...@example.com。 */
function maskEmail(email: string) {
  return email.replace(/^(.{1,2}).*(@.*)$/, '$1...$2')
}

/** 钱包名单里的显示名称，例如 gramwallet 显示为 Gram Wallet；名单里没有时用钱包自报的名称。 */
function getWalletName(wallet: Wallet, wallets: WalletInfo[]) {
  const appName: unknown = wallet.device?.appName
  if (typeof appName !== 'string') return ''
  const isSame = (name: string) => name.toLowerCase() === appName.toLowerCase()
  return wallets.find((info) => isSame(info.appName) || isSame(info.name))?.name ?? appName.slice(0, 64)
}

function explainMissingCode() {
  alertNative({
    title: '未收到验证码？',
    message: [
      '1. 检查邮箱地址是否填写正确。',
      '2. 查看垃圾邮件和广告邮件文件夹。',
      '3. 邮件可能延迟，稍等片刻后刷新收件箱。',
      '4. 仍未收到时，倒计时结束后点“重新发送”。',
    ].join('\n'),
    action: '我已知晓',
  })
}

/** 验证码弹层（Figma 268:3597）：输满 6 位自动提交，结果用短提示。真正的输入框透明地盖在 6 个格子上，粘贴、自动填充和删除都由浏览器处理。 */
function CodeSheet({ email, resendAt, isBusy, onSubmit, onResend, onClose }: {
  email: string
  /** 可以重新发送的时间（毫秒时间戳）。 */
  resendAt: number
  isBusy: boolean
  onSubmit: (code: string) => Promise<void>
  onResend: () => void
  onClose: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [now, setNow] = useState(Date.now)
  const waitSeconds = Math.min(resendMs / 1000, Math.max(0, Math.ceil((resendAt - now) / 1000)))

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])

  async function changeCode(value: string) {
    // 不用 readOnly：iOS 会因此收起键盘，验证码错误后还要再点一次才能重输。
    if (isBusy) return
    const digits = value.replace(/\D/g, '').slice(0, codeLength)
    setCode(digits)
    if (digits.length < codeLength) return
    await onSubmit(digits)
    // 登录成功时本页已卸载；失败后清空，方便重新输入。
    setCode('')
  }

  return (
    <Sheet titleId="code-title" className="code-sheet" isLocked={isBusy} onClose={onClose}>
      <div className="code-body">
        <h2 id="code-title">验证</h2>
        <p id="code-hint">验证码已发送至 {maskEmail(email)}，请查收并输入 {codeLength} 位验证码。</p>
        <div className="code-field">
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={`${codeLength} 位验证码`}
            aria-describedby="code-hint"
            value={code}
            // 文字不可见，点按任何格子都从末尾继续输入。
            onClick={(event) => event.currentTarget.setSelectionRange(codeLength, codeLength)}
            onChange={(event) => void changeCode(event.target.value)}
          />
          {Array.from({ length: codeLength }, (_, index) => (
            <span
              key={index}
              className={index === Math.min(code.length, codeLength - 1) ? 'current' : undefined}
              aria-hidden="true"
            >
              {code[index]}
            </span>
          ))}
        </div>
        {/* 点按这一行时焦点留在输入框，键盘不收起。 */}
        <div className="code-resend" onMouseDown={(event) => event.preventDefault()}>
          <button type="button" className="code-help" onClick={explainMissingCode}>
            <span>未收到验证码？</span>
          </button>
          <button
            type="button"
            className={waitSeconds > 0 ? 'waiting' : undefined}
            disabled={isBusy || waitSeconds > 0}
            onClick={() => {
              setCode('')
              inputRef.current?.focus()
              onResend()
            }}
          >
            {waitSeconds > 0 ? `${waitSeconds} 秒后重新发送` : '重新发送'}
          </button>
        </div>
      </div>
    </Sheet>
  )
}

/** 会员登录页（Figma 175:6957）：电子邮箱、Telegram 和 TON Connect 各自独立。登录成功后由 MemberShell 换页。 */
export function MemberAuthScreen({ status, session, config }: {
  status: LoginStatus
  session: MemberSession
  config: ApiConfig | null
}) {
  /** 打开本页时说明为什么需要重新登录，之后只提示用户操作的结果。 */
  const [entryNotice] = useState(() => loginNotice(status))
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [resendAt, setResendAt] = useState(0)
  const [isCodeOpen, setIsCodeOpen] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('idle')
  const stepRef = useRef<Step>('idle')
  const challengeRef = useRef<Challenge | null>(null)
  const walletsRef = useRef<WalletInfo[]>([])
  const ui = useContext(TonConnectUIContext)
  // 等待钱包时有钱包弹窗；弹窗关掉后仍可改用其他方式。
  const isBusy = step !== 'idle' && step !== 'connecting'

  useEffect(() => {
    if (entryNotice) showToast(entryNotice)
  }, [entryNotice])

  /** 结果替换进度提示；没有结果时收起它。 */
  const finish = useCallback((result = '') => {
    stepRef.current = 'idle'
    setStep('idle')
    showToast(result)
  }, [])

  // 开始其他操作时作废上一次钱包登录，之后才到的连接不再登录。SDK 里的连接参数留到下次打开钱包列表时再换（walletPrompt.ts）：
  // 钱包连上后弹窗还在退场，此时改参数会让弹窗里的二维码重新发起连接并抛错，后面的提示全部丢失。
  function begin(next: Step) {
    challengeRef.current = null
    stepRef.current = next
    setStep(next)
    showToast(mailProgress[next] ?? '', mailProgressMs)
  }

  const submitTon = useCallback(async (wallet: Wallet, challenge: Challenge) => {
    // 每个挑战只提交一次。
    challengeRef.current = null
    if (!config?.domain) return
    const proof = getTonLogin(wallet, { chain: config.chain, domain: config.domain, challenge }, Date.now())
    if (proof.status !== 'valid') {
      finish(proofNotice(proof.status, config.network))
      return
    }
    stepRef.current = 'verifying'
    setStep('verifying')
    const result = await session.loginTon(proof.binding, getWalletName(wallet, walletsRef.current))
    finish(resultNotice(result?.status))
  }, [config, session, finish])

  useEffect(() => {
    if (!ui) return
    // 直接订阅 connector：ui.onStatusChange 先查钱包名单，名单里没有这个钱包时抛错，已连接却不会通知。
    return ui.connector.onStatusChange((wallet) => {
      if (wallet && challengeRef.current) void submitTon(wallet, challengeRef.current)
    }, (error) => {
      if (!challengeRef.current) return
      challengeRef.current = null
      finish(
        error instanceof WalletWrongNetworkError
          ? proofNotice('wrongNetwork', config?.network)
          : error instanceof UserRejectsError ? '已取消钱包登录' : '钱包连接失败，请重试',
      )
      ui.closeModal()
    })
  }, [ui, config, submitTon, finish])

  useEffect(() => {
    if (!ui) return
    return ui.onModalStateChange((state) => {
      if (state.status !== 'closed' || state.closeReason !== 'action-cancelled') return
      // 保留挑战：在钱包里确认后回到本页，用户常在结果送达前就关掉弹窗，随后到达的连接仍然登录。
      if (stepRef.current === 'connecting') finish('已关闭钱包弹窗，在钱包中确认后仍会登录')
    })
  }, [ui, finish])

  useEffect(() => {
    cancelWalletWait()
    return () => {
      challengeRef.current = null
    }
  }, [])

  async function sendCode(address: string) {
    const isResend = isCodeOpen
    begin('sending')
    const result = await session.sendEmailCode(address)
    if (result.status !== 'ok') {
      const failure = isResend ? '验证码重新发送失败，请重试' : '验证码发送失败，请重试'
      finish(result.status === 'error' ? failure : loginNotice(result.status))
      return
    }
    finish(isResend ? '验证码已重新发送' : '验证码已发送')
    setSentTo(address)
    setResendAt(Date.now() + resendMs)
    setIsCodeOpen(true)
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isBusy) return
    const address = email.trim()
    if (!event.currentTarget.checkValidity()) {
      showToast(address ? '邮箱格式不正确' : '请输入电子邮箱')
    } else if (address === sentTo) {
      // 弹层误关后直接回到输入，不重复发信；需要新验证码时在弹层里重新发送。
      setIsCodeOpen(true)
    } else {
      // 让键盘在发送期间留着：iOS 只允许在点按时唤起键盘，弹层要等发送成功才打开，那时只能接着用。
      emailRef.current?.focus()
      void sendCode(address)
    }
  }

  async function submitCode(code: string) {
    begin('email')
    const result = await session.loginEmail(sentTo, code)
    finish(resultNotice(result?.status))
  }

  async function startTelegram() {
    begin('telegram')
    const result = await session.loginTelegram()
    finish(resultNotice(result?.status ?? session.getState().status))
  }

  async function startTon() {
    if (!ui || !config?.domain || !config.payloadField) {
      showToast('当前环境未配置 TON Connect 登录')
      return
    }
    begin('preparing')
    const result = await session.requestTonChallenge()
    if (result.status !== 'ok') {
      finish(loginNotice(result.status))
      return
    }
    challengeRef.current = result.challenge
    try {
      // 恢复中的旧连接没有这次登录的签名，也要在打开列表前放弃。
      await dropWallet(ui)
      ui.setConnectRequestParameters({ state: 'ready', value: { tonProof: result.challenge.payload } })
      stepRef.current = 'connecting'
      setStep('connecting')
      // 弹窗用的同一份名单，只为登录后显示钱包名称；拿不到也不影响登录。
      void ui.getWallets().then((wallets) => {
        walletsRef.current = wallets
      }, () => {})
      await ui.openModal()
    } catch {
      challengeRef.current = null
      finish('无法打开钱包连接，请重试')
    }
  }

  return (
    <LoginFrame>
      <p className="login-notice"><Loading>{progress[step]}</Loading></p>
      <div className="login-actions">
        <form className="login-email" noValidate onSubmit={submitEmail}>
          <input
            ref={emailRef}
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            aria-label="电子邮箱"
            aria-describedby="login-terms"
            placeholder="请输入电子邮箱"
            value={email}
            // 发送期间不设只读，否则 iOS 收起键盘。
            readOnly={isBusy && step !== 'sending'}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit" disabled={isBusy} aria-busy={step === 'sending'}>发送验证码</button>
        </form>
        <p className="login-or">或</p>
        <div className="login-methods">
          <button
            type="button"
            disabled={isBusy}
            aria-label="使用 Telegram 登录"
            aria-describedby="login-terms"
            aria-busy={step === 'telegram'}
            onClick={() => void startTelegram()}
          >
            <Icon className="login-telegram" src={assets.iconTelegram} size={14.118} height={11.7} />
            Telegram
          </button>
          <button
            type="button"
            disabled={isBusy}
            aria-label="使用 TON Connect 登录"
            aria-describedby="login-terms"
            aria-busy={step === 'preparing' || step === 'verifying'}
            onClick={() => void startTon()}
          >
            <Icon src={assets.tokenTon} size={19} />
            TON Connect
          </button>
        </div>
      </div>
      {isCodeOpen && (
        <CodeSheet
          email={sentTo}
          resendAt={resendAt}
          isBusy={isBusy}
          onSubmit={submitCode}
          onResend={() => void sendCode(sentTo)}
          onClose={() => setIsCodeOpen(false)}
        />
      )}
    </LoginFrame>
  )
}
