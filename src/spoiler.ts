import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

// 资产卡的粒子效果，按项目负责人 2026-12-25 提供的参考视频，用 canvas 画，不加依赖。遮住时文字先碎成保持字形的小点，
// 从左到右散开，同时一片圆角的粒子云从文字的宽度铺到固定的宽度；显示时倒着播放。粒子云的宽度与金额无关，看不出有几位数。
// 粒子的寿命和淡入淡出参考 spoilerjs（MIT，Copyright (c) 2025 Shajid Hasan，https://github.com/shajidhasan/spoilerjs）。

/** 粒子云里的点。x 和 y 是离中心的距离（像素），drift 为每秒移动的像素，age 和 life 为秒。 */
type Dot = { x: number; y: number; driftX: number; driftY: number; radius: number; alpha: number; age: number; life: number }
/** 文字碎成的点。x 和 y 是离中心的距离，move 是散开的距离，delay 是开始散开时的进度。 */
type Grain = { x: number; y: number; moveX: number; moveY: number; alpha: number; delay: number }

const changeSeconds = 0.55
/** 粒子云每 100 平方像素的点数。 */
const density = 12
/** 粒子云边缘外这么多像素里，点逐渐变淡，四周没有直边。 */
const fringe = 5
/** 文字碎成的点的间距。 */
const grainSize = 1.5
const grainReach = 15
/** 进度在这之前，文字与碎成的点互相淡入淡出。 */
const textEnd = 0.08
/** 没有过渡时约每秒画 30 次，粒子移动很慢，看不出差别，更省电。 */
const restFrameMs = 30

const clamp = (value: number, max = 1) => Math.min(Math.max(value, 0), max)

function makeDot(width: number, height: number): Dot {
  const angle = Math.random() * 2 * Math.PI
  const speed = 3 + Math.random() * 8
  return {
    x: (Math.random() - 0.5) * (width + 2 * fringe), y: (Math.random() - 0.5) * (height + 2 * fringe),
    driftX: Math.cos(angle) * speed, driftY: Math.sin(angle) * speed,
    radius: 0.8 + Math.random() * 0.6, alpha: Math.random() < 0.4 ? 1 : 0.3 + Math.random() * 0.5, age: 0, life: 0.8 + Math.random() * 1.4,
  }
}

/** 把页面上的文字画到一张很小的图上，一个像素对应一个点，像素的不透明度就是点的明暗。 */
function makeGrains(canvas: HTMLCanvasElement, text: HTMLElement): Grain[] {
  // 数字可能正在弹跳（Ticker），直接取它停下后的位置。
  for (const animation of text.getAnimations({ subtree: true })) animation.finish()
  const area = canvas.getBoundingClientRect()
  const image = document.createElement('canvas')
  image.width = Math.ceil(area.width / grainSize)
  image.height = Math.ceil(area.height / grainSize)
  const context = image.getContext('2d', { willReadFrequently: true })
  if (!context || !image.width || !image.height) return []
  context.scale(1 / grainSize, 1 / grainSize)
  const range = document.createRange()
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  while (nodes.nextNode()) {
    const node = nodes.currentNode as Text
    if (!node.parentElement || node.parentElement.closest('.sr-only')) continue
    const { fontWeight, fontSize, fontFamily } = getComputedStyle(node.parentElement)
    context.font = `${fontWeight} ${fontSize} ${fontFamily}`
    range.selectNodeContents(node)
    const { left, top } = range.getBoundingClientRect()
    context.fillText(node.data, left - area.left, top - area.top + context.measureText(node.data).fontBoundingBoxAscent)
  }
  const { data } = context.getImageData(0, 0, image.width, image.height)
  const grains: Grain[] = []
  for (let index = 0; index < image.width * image.height; index += 1) {
    const alpha = data[4 * index + 3] / 255
    if (alpha < 0.2) continue
    const column = index % image.width
    const angle = Math.random() * 2 * Math.PI
    const reach = grainReach * (0.3 + 0.7 * Math.random())
    grains.push({
      x: (column + 0.5) * grainSize - area.width / 2, y: (Math.floor(index / image.width) + 0.5) * grainSize - area.height / 2,
      moveX: Math.cos(angle) * reach, moveY: Math.sin(angle) * reach, alpha, delay: 0.2 * column / image.width + 0.1 * Math.random(),
    })
  }
  return grains
}

/** 粒子的颜色是 canvas 的文字颜色，粒子云的大小是 --cloud-width 和 --cloud-height。系统要求减少动态效果时粒子静止，直接切换。 */
export function startSpoiler(canvas: HTMLCanvasElement, text: HTMLElement, isHidden: boolean) {
  const context = canvas.getContext('2d')
  // 所有点都是这张圆点图缩放而成，比逐个画圆快。
  const point = document.createElement('canvas')
  point.width = point.height = 16
  const pointContext = point.getContext('2d')
  const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let color = ''
  let dots: Dot[] = []
  let grains: Grain[] = []
  let cloud = { width: 0, height: 0 }
  let textWidth = 0
  /** 遮住的进度，0 为全部显示，1 为全部遮住。 */
  let covered = isHidden ? 1 : 0
  let target = covered
  let frame = 0
  let drawnAt = 0

  const drawPoint = (x: number, y: number, radius: number, alpha: number) => {
    if (!context || alpha <= 0) return
    context.globalAlpha = alpha
    context.drawImage(point, x - radius, y - radius, 2 * radius, 2 * radius)
  }

  const draw = (seconds: number) => {
    const { clientWidth: width, clientHeight: height } = canvas
    text.style.setProperty('--shown', `${clamp(1 - covered / textEnd)}`)
    context?.clearRect(-width / 2, -height / 2, width, height)
    if (covered === 0) return
    const nextColor = getComputedStyle(canvas).color
    if (pointContext && nextColor !== color) {
      color = nextColor
      pointContext.clearRect(0, 0, 16, 16)
      pointContext.fillStyle = color
      pointContext.beginPath()
      pointContext.arc(8, 8, 7.5, 0, 2 * Math.PI)
      pointContext.fill()
    }

    if (covered < 1) {
      for (const { x, y, moveX, moveY, alpha, delay } of grains) {
        const gone = clamp((covered - delay) / 0.55)
        drawPoint(x + moveX * gone * gone, y + moveY * gone * gone, 0.95, alpha * clamp(2 - 2 * gone))
      }
    }

    // 粒子云从文字的大小铺开，同时变亮。
    const spread = clamp((covered - 0.25) / 0.75)
    const grown = spread * (2 - spread)
    const scaleX = 1 + (textWidth / cloud.width - 1) * (1 - grown)
    const scaleY = 1 - 0.2 * (1 - grown)
    const corner = 0.45 * cloud.height
    dots = dots.map((dot) => (dot.age < dot.life ? dot : makeDot(cloud.width, cloud.height)))
    for (const dot of dots) {
      dot.age += seconds
      const x = dot.x + dot.driftX * dot.age
      const y = dot.y + dot.driftY * dot.age
      const outside = Math.hypot(
        Math.max(Math.abs(x) - cloud.width / 2 + corner, 0), Math.max(Math.abs(y) - cloud.height / 2 + corner, 0),
      ) - corner
      const fade = clamp(Math.min(dot.age, dot.life - dot.age) / (0.25 * dot.life))
      drawPoint(x * scaleX, y * scaleY, dot.radius, dot.alpha * fade * spread * clamp(1 - outside / fringe))
    }
  }

  const step = (time: number) => {
    const isChanging = covered !== target
    if (isChanging || time - drawnAt >= restFrameMs) {
      const seconds = drawnAt ? Math.min((time - drawnAt) / 1000, 0.05) : 0
      drawnAt = time
      if (isChanging) covered = clamp(covered + (target ? seconds : -seconds) / changeSeconds)
      draw(seconds)
    }
    frame = covered === 0 && target === 0 ? 0 : window.requestAnimationFrame(step)
  }

  const wake = () => {
    if (isStill) {
      covered = target
      draw(0)
    } else if (!frame) {
      // 停下的时间不算进第一帧。
      drawnAt = 0
      frame = window.requestAnimationFrame(step)
    }
  }

  // 改变大小会清空画布，立即重画。坐标以画布正中为原点，文字和粒子云都在正中，所以文字变长时点的位置不变。
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas
    const scale = Math.min(window.devicePixelRatio || 1, 3)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context?.setTransform(scale, 0, 0, scale, width * scale / 2, height * scale / 2)
    if (!dots.length) {
      const style = getComputedStyle(canvas)
      cloud = { width: parseFloat(style.getPropertyValue('--cloud-width')), height: parseFloat(style.getPropertyValue('--cloud-height')) }
      dots = Array.from({ length: Math.round((cloud.width + 2 * fringe) * (cloud.height + 2 * fringe) * density / 100) }, () => {
        const dot = makeDot(cloud.width, cloud.height)
        return { ...dot, age: Math.random() * dot.life }
      })
    }
    draw(0)
  })
  observer.observe(canvas)
  wake()

  return {
    /** 过渡到一半时再切换，从当前的样子返回。 */
    toggle(isHidden: boolean) {
      const next = isHidden ? 1 : 0
      if (next === target) return
      if (covered === target && !isStill) {
        grains = makeGrains(canvas, text)
        textWidth = text.offsetWidth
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

/** isHidden 时用粒子遮住 text。canvas 与 text 在同一个定位元素里，正中对齐。 */
export function useSpoiler(canvas: RefObject<HTMLCanvasElement | null>, text: RefObject<HTMLElement | null>, isHidden: boolean) {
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
    spoiler.current?.toggle(isHidden)
  }, [isHidden])
}
