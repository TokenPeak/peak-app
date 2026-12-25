import { createElement, Fragment, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { en } from './locales/en.ts'
import { zhCN } from './locales/zh-CN.ts'

/** 界面文字的键，以 locales/zh-CN.ts 为准。 */
export type TextKey = keyof typeof zhCN

/**
 * 全部语言，也是语言选择弹层的选项：国旗和这种语言自己的名称，不翻译。增加语言：在 locales/ 加一个文件，在这里加一行。
 * id 同时用于 <html lang>、日期格式和文档站的地址，文档站也要有这种语言。
 */
export const languages = [
  { id: 'zh-CN', flag: '🇨🇳', name: '简体中文', texts: zhCN },
  { id: 'en', flag: '🇺🇸', name: 'English', texts: en },
] as const

type LanguageEntry = (typeof languages)[number]
export type Language = LanguageEntry['id']

const storageKey = 'peak.language'

let current: LanguageEntry = languages[0]
const listeners = new Set<() => void>()

function applyLanguage(language: LanguageEntry) {
  current = language
  document.documentElement.lang = language.id
  listeners.forEach((listener) => listener())
}

const findLanguage = (id: string | null) => languages.find((language) => language.id === id)

/** 首次渲染前调用：用保存的选择；没有选过时用 preferred（Telegram 或浏览器的语言，只比较主语言，zh-TW 也用简体中文），没有这种语言时用英文。 */
export function startLanguage(preferred: string) {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(storageKey)
  } catch {
    // 存储不可用时按首次访问处理。
  }
  const toPrimary = (id: string) => id.split('-')[0].toLowerCase()
  applyLanguage(findLanguage(saved)
    ?? languages.find(({ id }) => toPrimary(id) === toPrimary(preferred))
    ?? languages[1])
}

/** 切换语言并记住选择。与深色模式一样是设备偏好，退出登录后保留。 */
export function setLanguage(id: Language) {
  applyLanguage(findLanguage(id) ?? current)
  try {
    localStorage.setItem(storageKey, id)
  } catch {
    // WebView 禁用存储时只在当前页面生效。
  }
}

export const currentLanguage = () => current.id

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shell 调用一次，语言变化时所有页面随它重新渲染，不重新挂载，登录和页面状态都保留。 */
export function useLanguage() {
  return useSyncExternalStore(subscribe, currentLanguage, currentLanguage)
}

/** 当前语言的文字，{name} 由 values 填入。在渲染或弹出提示时调用；模块顶层的常量只存键，用到时再翻译，否则不会随语言切换。 */
export function translate(key: TextKey, values: Record<string, string | number> = {}) {
  return current.texts[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder))
}

/** 同 translate，用于中间有链接、加粗或其他元素的句子：{name} 处放入 nodes 里的元素，位置由各语言的文字决定。 */
export function translateNodes(key: TextKey, nodes: Record<string, ReactNode>) {
  return current.texts[key].split(/\{(\w+)\}/).map((part, index) => (
    index % 2 ? createElement(Fragment, { key: part }, nodes[part]) : part
  ))
}
