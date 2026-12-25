import { useSyncExternalStore } from 'react'

type ToastMessage = { id: number; text: string }

// ponytail: 一次只显示一条；需要排队或带按钮时再扩展。
const visibleMs = 3000
/** 超过 20 个字的提示按字数延长，来得及读完。 */
const readingMs = 150

let current: ToastMessage | null = null
let lastId = 0
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function publish(next: ToastMessage | null) {
  current = next
  listeners.forEach((listener) => listener())
}

/**
 * 在页面底部显示一条短提示，3 秒后自动消失（较长的文字稍久），新提示替换旧提示。任何地方都可以直接调用：showToast('已复制')。
 * 弹层打开时显示在弹层上方。进行中的提示可用 duration 留得更久，再由结果替换；空文字立即收起当前提示。
 * 只用于看漏也没关系的结果。需要重试、需要用户处理的错误留在页面上（见 AGENTS.md）。
 */
export function showToast(text: string, duration = Math.max(visibleMs, text.length * readingMs)) {
  clearTimeout(timer)
  lastId += 1
  publish(text ? { id: lastId, text } : null)
  timer = setTimeout(() => publish(null), duration)
}

const getToast = () => current

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 只供 Toast 组件（ui/chrome.tsx）使用。 */
export function useToast() {
  return useSyncExternalStore(subscribe, getToast, getToast)
}
