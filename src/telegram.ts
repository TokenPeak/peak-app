import { useEffect, useEffectEvent, useSyncExternalStore } from 'react'

// Telegram Mini App 顶栏原生返回按钮（Bot API 6.1+）。脚本 telegram-web-app.js 由 startTelegram 在首次渲染前加载，
// index.html 只预加载同一地址，加载失败或超时都不阻断应用启动。
// https://core.telegram.org/bots/webapps#backbutton
const telegramScript = 'https://telegram.org/js/telegram-web-app.js?65'
// 等待上限：超时先启动应用并显示页面自带的返回按钮，脚本迟到时再接管（connectTelegram）。
const telegramTimeout = 3000

type TelegramBackButton = {
  show: () => void
  hide: () => void
  onClick: (callback: () => void) => void
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        platform?: string
        isVersionAtLeast?: (version: string) => boolean
        BackButton?: TelegramBackButton
        disableVerticalSwipes?: () => void
        setHeaderColor?: (color: string) => void
        setBottomBarColor?: (color: string) => void
        HapticFeedback?: { impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => unknown }
        openLink?: (url: string) => void
        initData?: string
        initDataUnsafe?: { user?: Record<string, unknown> }
        showPopup?: (
          params: { title?: string; message: string; buttons?: { id?: string; type?: 'cancel'; text?: string }[] },
          callback?: (buttonId: string) => void,
        ) => void
      }
    }
  }
}

// 普通浏览器里脚本也会定义 WebApp，但 platform 为 'unknown'，此时不算在 Telegram 内。
export function getTelegramApp() {
  const app = typeof window === 'undefined' ? undefined : window.Telegram?.WebApp
  if (!app) return null
  const platform = app.platform
  return typeof platform === 'string' && platform.trim() !== '' && platform !== 'unknown'
    && typeof app.isVersionAtLeast === 'function' ? app : null
}

let button: TelegramBackButton | null = null
let haptic: Required<NonNullable<Window['Telegram']>>['WebApp']['HapticFeedback']
// 登记页面级返回，以及在当前页面打开的钱包列表（walletPrompt.ts），最后注册的生效；弹层内部的返回不在这里登记。
const handlers: (() => void)[] = []

const buttonListeners = new Set<() => void>()

function sync() {
  if (handlers.length > 0) button?.show()
  else button?.hide()
}

function loadScript(timeout: number) {
  return new Promise<void>((resolve) => {
    const script = document.createElement('script')
    const timer = setTimeout(() => {
      keepLaunchParams()
      resolve()
    }, timeout)
    script.src = telegramScript
    script.onload = () => {
      clearTimeout(timer)
      connectTelegram()
      resolve()
    }
    script.onerror = () => resolve()
    document.head.append(script)
  })
}

/**
 * 脚本执行时才读取地址里的启动参数，而应用启动后会把地址改成页面路径。脚本迟到时先按它自己的格式存进它会读取的 sessionStorage，
 * 否则这个窗口之后（包括刷新后）都会被当成普通浏览器。
 */
function keepLaunchParams() {
  const params = Object.fromEntries(new URLSearchParams(window.location.hash.slice(1)))
  if (!params.tgWebAppPlatform) return
  try {
    window.sessionStorage.setItem('__telegram__initParams', JSON.stringify(params))
  } catch {
    // 存储不可用时，脚本迟到后仍按普通浏览器处理。
  }
}

/** 轻触一次，类似键盘触感：Telegram 内用 HapticFeedback（Bot API 6.1+），其他浏览器用 vibrate（iOS Safari 不支持，没有反馈）。 */
export function playTap() {
  if (haptic) haptic.impactOccurred('light')
  else navigator.vibrate?.(10)
}

/** main.tsx 在首次渲染前调用一次：等脚本加载、失败或超时。超时后脚本才到的，到时再接管。 */
export async function startTelegram(timeout = telegramTimeout) {
  // 点按按钮或链接时轻触一次（playTap）。挂在 click 上：手指按在列表行上滚动不会触发，禁用的按钮也不产生 click。
  // https://core.telegram.org/bots/webapps#hapticfeedback
  document.addEventListener('click', (event) => {
    if (event.composedPath().some((node) => node instanceof Element && node.matches('button, a[href]'))) playTap()
  }, true)
  await loadScript(timeout)
}

/** 原生返回执行页面返回，交易弹层打开时也一样；在当前页面打开的钱包列表则先由它关闭。 */
function connectTelegram() {
  const app = getTelegramApp()
  // 内容滚到顶后继续下拉时不再收起 Mini App（Bot API 7.7+）；拖动 Telegram 顶栏仍可收起或关闭。
  // https://core.telegram.org/bots/webapps#initializing-mini-apps
  if (app?.isVersionAtLeast?.('7.7')) app.disableVerticalSwipes?.()
  // 顶栏和底栏用品牌紫（--action，深浅色相同，切换主题时不用更新）。
  // 顶栏任意颜色需要 Bot API 6.9+，更早的版本会抛错；底栏需要 7.10+，在 Android 上也用于系统导航栏。
  const barColor = getComputedStyle(document.documentElement).getPropertyValue('--action').trim()
  if (barColor && app?.isVersionAtLeast?.('6.9')) app.setHeaderColor?.(barColor)
  if (barColor && app?.isVersionAtLeast?.('7.10')) app.setBottomBarColor?.(barColor)
  haptic = app?.isVersionAtLeast?.('6.1') ? app.HapticFeedback : undefined
  button = app?.isVersionAtLeast?.('6.1') ? (app.BackButton ?? null) : null
  if (!button) return
  button.onClick(() => handlers[handlers.length - 1]?.())
  sync()
  for (const listener of buttonListeners) listener()
}

const hasButton = () => button !== null

function watchButton(listener: () => void) {
  buttonListeners.add(listener)
  return () => { buttonListeners.delete(listener) }
}

/**
 * 用户在钱包应用里授权后回到哪里（TON Connect 的 returnStrategy）。只传能把应用切回前台的固定地址：
 * SDK 默认的 back 可能把含 Telegram 登录数据的完整地址写进钱包链接，none 则让 Gram Wallet 等钱包停在原处。
 * 其他浏览器没有这样的地址，打开本站网址会新开一页、丢掉等待中的登录，因此由用户自己切回。
 */
export function getWalletReturn(userAgent = navigator.userAgent): 'none' | `${string}://${string}` {
  if (getTelegramApp()) return 'tg://resolve'
  if (userAgent.includes('CriOS')) return 'googlechrome://'
  return userAgent.includes('FxiOS') ? 'firefox://' : 'none'
}

/**
 * 启动数据里的 Telegram 名称、头像和语言：前两项只用于用 Telegram 登录后的“我的”页，语言只决定首次访问的界面语言。
 * 客户端未经校验，不参与登录和接口请求。
 * 普通浏览器里返回 null；头像只接受 https 地址。
 */
export function getTelegramUser() {
  const app = typeof window === 'undefined' ? undefined : window.Telegram?.WebApp
  if (!app?.platform || app.platform === 'unknown') return null
  const user = app.initDataUnsafe?.user ?? {}
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const photo = text(user.photo_url)
  return {
    name: [text(user.first_name), text(user.last_name)].filter(Boolean).join(' '),
    photo: photo.startsWith('https://') ? photo : '',
    language: text(user.language_code),
  }
}

/**
 * 原生确认弹窗，返回用户是否点了 action：Telegram 内用 showPopup（Bot API 6.2+，标题最多 64 字、正文最多 256 字），
 * 其他环境用浏览器的 confirm，按钮文字由浏览器决定。cancel 是另一个按钮的文字，默认用 Telegram 的“取消”。
 * 已有弹窗打开时 showPopup 会抛错，这时没有显示，返回 null，可按取消处理。
 * https://core.telegram.org/bots/webapps#popupparams
 */
export function confirmNative({ title, message, action, cancel }: { title: string; message: string; action: string; cancel?: string }) {
  const app = getTelegramApp()
  if (!app?.isVersionAtLeast?.('6.2') || !app.showPopup) return Promise.resolve(window.confirm(message))
  return new Promise<boolean | null>((resolve) => {
    try {
      app.showPopup?.({ title, message, buttons: [{ id: 'confirm', text: action }, cancel ? { text: cancel } : { type: 'cancel' }] },
        (buttonId) => resolve(buttonId === 'confirm'))
    } catch {
      resolve(null)
    }
  })
}

/** 原生说明弹窗，只有一个按钮 action：Telegram 内用 showPopup，其他环境用浏览器的 alert（按钮文字由浏览器决定）。 */
export function alertNative({ title, message, action }: { title: string; message: string; action: string }) {
  const app = getTelegramApp()
  if (!app?.isVersionAtLeast?.('6.2') || !app.showPopup) return window.alert(`${title}\n\n${message}`)
  try {
    app.showPopup({ title, message, buttons: [{ text: action }] })
  } catch {
    // 已有弹窗打开时 showPopup 会抛错，保留已打开的那个。
  }
}

/**
 * 打开站外网页，只能在点按时调用：Telegram 内交给 Telegram 打开，用内置还是系统浏览器由它决定，小程序保持打开；其他环境新开标签页。
 * https://core.telegram.org/bots/webapps#initializing-mini-apps
 */
export function openLink(url: string) {
  const app = getTelegramApp()
  if (app?.openLink) app.openLink(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}

/** 注册一个返回处理，返回注销函数；重复注销不会移除其他处理。 */
export function addBackHandler(handler: () => void) {
  handlers.push(handler)
  sync()
  return () => {
    const index = handlers.indexOf(handler)
    if (index >= 0) handlers.splice(index, 1)
    sync()
  }
}

/**
 * Telegram 内把页面的 onBack 交给顶栏原生返回并返回 true，页面不再显示自己的返回按钮；普通浏览器返回 false。
 * 弹层内部回到上一步的返回不用它。
 */
export function useTelegramBack(onBack: () => void) {
  const run = useEffectEvent(onBack)
  useEffect(() => addBackHandler(() => run()), [])
  return useSyncExternalStore(watchButton, hasButton, hasButton)
}
