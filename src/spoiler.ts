import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

// Telegram 剧透文字的粒子效果，用 canvas 画，不加依赖。粒子的寿命、明暗和淡入淡出参考 spoilerjs
// （MIT，Copyright (c) 2025 Shajid Hasan，https://github.com/shajidhasan/spoilerjs）。它只能揭开一次，
// 这里另写了从点击处擦除和收回：文字按一个圆显示（peak.css 的 .spoiler-text），圆外是粒子，圆扩大为擦除，缩小为恢复。

export type Point = { x: number; y: number }

/** 位置是画布宽高的比例，画布随文字变宽变窄时粒子仍铺满。drift 为每秒移动的像素，age 和 life 为秒。 */
type Dot = Point & { driftX: number; driftY: number; size: number; alpha: number; age: number; life: number }

/** 每 100 平方像素的粒子数。 */
const density = 15
const eraseSeconds = 0.5
/** 圆边缘内侧这么多像素里，粒子一边淡出一边被推开。 */
const edge = 24
const push = 10
/** 没有擦除或恢复时约每秒画 30 次，粒子移动很慢，看不出差别，更省电。 */
const restFrameMs = 30

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)

function makeDot(): Dot {
  const angle = Math.random() * 2 * Math.PI
  const speed = 1 + Math.random() * 5
  return {
    x: Math.random(), y: Math.random(), driftX: Math.cos(angle) * speed, driftY: Math.sin(angle) * speed,
    size: 0.8 + Math.random() * 0.8, alpha: Math.random() < 0.5 ? 1 : 0.3 + Math.random() * 0.3, age: 0, life: 1 + Math.random() * 2,
  }
}

/** 粒子的颜色是 canvas 的文字颜色。系统要求减少动态效果时粒子静止，直接切换。 */
export function startSpoiler(canvas: HTMLCanvasElement, text: HTMLElement, isHidden: boolean) {
  const context = canvas.getContext('2d')
  const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let dots: Dot[] = []
  let center: Point = { x: 0, y: 0 }
  /** 擦除的进度，0 为全部遮住，1 为全部显示。 */
  let erased = isHidden ? 0 : 1
  let target = erased
  let frame = 0
  let drawnAt = 0

  const draw = (seconds: number) => {
    const { clientWidth: width, clientHeight: height, offsetLeft, offsetTop } = canvas
    const color = getComputedStyle(canvas).color
    const reach = Math.hypot(Math.max(center.x, width - center.x), Math.max(center.y, height - center.y)) + edge
    const radius = reach * erased * (2 - erased)
    text.style.setProperty('--x', `${center.x + offsetLeft}px`)
    text.style.setProperty('--y', `${center.y + offsetTop}px`)
    // 全部显示后文字还会变长（完整精度、价格变化），不再按圆裁切。
    text.style.setProperty('--radius', erased === 1 ? '200vmax' : `${radius}px`)
    if (!context) return
    context.clearRect(0, 0, width, height)
    if (erased === 1) return
    context.fillStyle = color
    dots = dots.map((dot) => (dot.age < dot.life ? dot : makeDot()))
    for (const dot of dots) {
      dot.age += seconds
      const x = dot.x * width + dot.driftX * dot.age
      const y = dot.y * height + dot.driftY * dot.age
      const distance = Math.hypot(x - center.x, y - center.y) || 1
      const gone = clamp((radius - distance) / edge, 1)
      const fade = clamp(Math.min(dot.age, dot.life - dot.age) / (0.2 * dot.life), 1)
      context.globalAlpha = dot.alpha * fade * (1 - gone)
      const moved = gone * push / distance
      context.fillRect(x + (x - center.x) * moved, y + (y - center.y) * moved, dot.size, dot.size)
    }
  }

  const step = (time: number) => {
    const isMoving = erased !== target
    if (isMoving || time - drawnAt >= restFrameMs) {
      const seconds = Math.min((time - drawnAt) / 1000, 0.05)
      drawnAt = time
      if (isMoving) erased = clamp(erased + (target ? seconds : -seconds) / eraseSeconds, 1)
      draw(seconds)
    }
    frame = erased === 1 && target === 1 ? 0 : window.requestAnimationFrame(step)
  }

  const wake = () => {
    if (isStill) {
      erased = target
      draw(0)
    } else frame ||= window.requestAnimationFrame(step)
  }

  // 改变大小会清空画布，立即重画。
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas
    const scale = Math.min(window.devicePixelRatio || 1, 3)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context?.setTransform(scale, 0, 0, scale, 0, 0)
    dots = Array.from({ length: Math.round(width * height * density / 100) }, (_, index) => {
      if (dots[index]) return dots[index]
      const dot = makeDot()
      return { ...dot, age: Math.random() * dot.life }
    })
    draw(0)
  })
  observer.observe(canvas)
  wake()

  return {
    /** from 是点击处的视口坐标，为 null（键盘操作）时从正中开始。擦除或恢复到一半时再点，沿原来的圆返回。 */
    toggle(isHidden: boolean, from: Point | null) {
      const next = isHidden ? 0 : 1
      if (next === target) return
      if (erased === target) {
        const { left, top, width, height } = canvas.getBoundingClientRect()
        center = from ? { x: clamp(from.x - left, width), y: clamp(from.y - top, height) } : { x: width / 2, y: height / 2 }
      }
      target = next
      wake()
    },
    stop() {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    },
  }
}

/** isHidden 时用粒子遮住 text，变化时从 from 处擦除或收回。canvas 与 text 在同一个定位元素里。 */
export function useSpoiler(
  canvas: RefObject<HTMLCanvasElement | null>, text: RefObject<HTMLElement | null>, isHidden: boolean, from: Point | null,
) {
  const spoiler = useRef<ReturnType<typeof startSpoiler> | null>(null)
  const isHiddenRef = useRef(isHidden)

  useEffect(() => {
    if (!canvas.current || !text.current) return
    const started = startSpoiler(canvas.current, text.current, isHiddenRef.current)
    spoiler.current = started
    return () => started.stop()
  }, [canvas, text])

  useEffect(() => {
    isHiddenRef.current = isHidden
    spoiler.current?.toggle(isHidden, from)
  }, [isHidden, from])
}
