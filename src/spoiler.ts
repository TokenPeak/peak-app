import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

// 资产卡的粒子效果，按项目负责人 2026-12-25 提供的参考视频，用 canvas 画，不加依赖。遮住时文字碎成保持字形的小点，
// 这些点从左到右依次流动，铺成一片圆角的粒子云；显示时原路流回。粒子云的宽度与金额无关，看不出有几位数。

/** 离画布正中的距离，像素。 */
type Point = { x: number; y: number }
/** 粒子云里的点，在 x、y 附近来回飘动并明暗变化。pace 是快慢，phase 让每个点各不相同。 */
type Dot = Point & { reach: number; pace: number; phase: number; radius: number; alpha: number }
/** 文字碎成的点。 */
type Grain = Point & { alpha: number }
/** 过渡时一个粒子从文字里的点走到粒子云里的点。两边数量不同，多出来的一边没有对应的点，在途中淡入或淡出。 */
type Trip = { grain: Grain; dot: Dot; hasGrain: boolean; hasDot: boolean; delay: number; strayX: number; strayY: number }

const changeSeconds = 0.7
/** 每个粒子走完全程占整个过渡的比例，两头慢、中间快；其余是先后出发的时间差。 */
const tripSpan = 0.65
/** 粒子云每 100 平方像素的点数。 */
const density = 12
/** 粒子云边缘外这么多像素里，点逐渐变淡，四周没有直边。 */
const fringe = 5
/** 文字碎成的点的间距。 */
const grainSize = 1.5
/** 进度在这之前，文字与碎成的点互相淡入淡出。 */
const textEnd = 0.08
/** 没有过渡时约每秒画 30 次，粒子移动很慢，看不出差别，更省电。 */
const restFrameMs = 30

const clamp = (value: number, max = 1) => Math.min(Math.max(value, 0), max)

function makeDot(width: number, height: number): Dot {
  return {
    x: (Math.random() - 0.5) * (width + 2 * fringe), y: (Math.random() - 0.5) * (height + 2 * fringe),
    reach: 2 + Math.random() * 3, pace: 1 + Math.random() * 1.5, phase: Math.random() * 2 * Math.PI,
    radius: 0.8 + Math.random() * 0.6, alpha: Math.random() < 0.5 ? 1 : 0.4 + Math.random() * 0.5,
  }
}

/** 从左到右分成 24 列，每列从上到下排好。两组点按这个顺序配对，相邻的粒子走相近的路，文字像液体一样整片铺开。 */
function sortByColumn<T extends Point>(points: T[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x)
  const size = Math.ceil(sorted.length / 24)
  return Array.from({ length: 24 }, (_, column) => sorted.slice(column * size, (column + 1) * size).sort((a, b) => a.y - b.y)).flat()
}

function makeTrips(grains: Grain[], dots: Dot[]): Trip[] {
  if (!grains.length || !dots.length) return []
  const [from, to] = [sortByColumn(grains), sortByColumn(dots)]
  const count = Math.max(from.length, to.length)
  return Array.from({ length: count }, (_, index) => {
    const [grainIndex, dotIndex] = [from, to].map(({ length }) => Math.floor(index * length / count))
    return {
      grain: from[grainIndex], dot: to[dotIndex],
      hasGrain: !index || grainIndex !== Math.floor((index - 1) * from.length / count),
      hasDot: !index || dotIndex !== Math.floor((index - 1) * to.length / count),
      delay: 0.05 + 0.15 * index / count + 0.15 * Math.random(),
      strayX: (Math.random() - 0.5) * 12, strayY: (Math.random() - 0.5) * 12,
    }
  })
}

/** 把页面上的文字画到一张很小的图上，一个像素对应一个点，像素的不透明度就是点的明暗。 */
function makeGrains(canvas: HTMLCanvasElement, text: HTMLElement): Grain[] {
  // 数字可能正在弹跳（Ticker），直接取它停下后的位置。
  for (const animation of text.getAnimations({ subtree: true })) animation.finish()
  const area = canvas.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = canvas
  // 停在导航栏里时画布和文字各自缩小了（assetDock.ts），换算成画布里的大小。
  const scale = area.width / width
  const textScale = text.getBoundingClientRect().width / text.offsetWidth / scale
  const image = document.createElement('canvas')
  image.width = Math.ceil(width / grainSize)
  image.height = Math.ceil(height / grainSize)
  const context = image.getContext('2d', { willReadFrequently: true })
  if (!context || !image.width || !image.height) return []
  context.scale(1 / grainSize, 1 / grainSize)
  const range = document.createRange()
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  while (nodes.nextNode()) {
    const node = nodes.currentNode as Text
    if (!node.parentElement || node.parentElement.closest('.sr-only')) continue
    const { fontWeight, fontSize, fontFamily, visibility } = getComputedStyle(node.parentElement)
    if (visibility === 'hidden') continue
    context.font = `${fontWeight} ${parseFloat(fontSize) * textScale}px ${fontFamily}`
    range.selectNodeContents(node)
    const { left, top } = range.getBoundingClientRect()
    context.fillText(node.data, (left - area.left) / scale, (top - area.top) / scale + context.measureText(node.data).fontBoundingBoxAscent)
  }
  const { data } = context.getImageData(0, 0, image.width, image.height)
  const grains: Grain[] = []
  for (let index = 0; index < image.width * image.height; index += 1) {
    const alpha = data[4 * index + 3] / 255
    if (alpha < 0.2) continue
    grains.push({
      x: (index % image.width + 0.5) * grainSize - width / 2, y: (Math.floor(index / image.width) + 0.5) * grainSize - height / 2, alpha,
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
  let trips: Trip[] = []
  let cloud = { width: 0, height: 0 }
  let seconds = 0
  /** 遮住的进度，0 为全部显示，1 为全部遮住。 */
  let covered = isHidden ? 1 : 0
  let target = covered
  /** 进度的方向和快慢，-1 到 1。中途返回时先减速再掉头，不会突然折返。 */
  let speed = 0
  let frame = 0
  let drawnAt = 0

  const drawPoint = (x: number, y: number, radius: number, alpha: number) => {
    if (!context || alpha <= 0) return
    context.globalAlpha = alpha
    context.drawImage(point, x - radius, y - radius, 2 * radius, 2 * radius)
  }

  /** 粒子云里的点现在的位置和明暗。 */
  const place = ({ x, y, reach, pace, phase, alpha }: Dot) => {
    const [nowX, nowY] = [x + reach * Math.sin(pace * seconds + phase), y + reach * Math.cos(1.3 * pace * seconds + 2 * phase)]
    const corner = 0.45 * cloud.height
    const outside = Math.hypot(
      Math.max(Math.abs(nowX) - cloud.width / 2 + corner, 0), Math.max(Math.abs(nowY) - cloud.height / 2 + corner, 0),
    ) - corner
    const twinkle = 0.2 + 0.8 * Math.sin(1.2 * pace * seconds + 3 * phase) ** 2
    return { x: nowX, y: nowY, alpha: alpha * twinkle * clamp(1 - outside / fringe) }
  }

  const draw = () => {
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
    // 取不到文字的形状时，粒子云原地淡入淡出。
    if (covered === 1 || !trips.length) {
      for (const dot of dots) {
        const { x, y, alpha } = place(dot)
        drawPoint(x, y, dot.radius, alpha * covered)
      }
      return
    }
    for (const { grain, dot, hasGrain, hasDot, delay, strayX, strayY } of trips) {
      const passed = clamp((covered - delay) / tripSpan)
      const way = passed * passed * (3 - 2 * passed)
      const end = place(dot)
      // 途中随细小的波浪偏开，相邻的点偏向相近，两头都回到原位。
      const sway = Math.sin(Math.PI * way)
      const waveX = 3 * Math.sin(0.2 * grain.y + 0.05 * grain.x + 3 * seconds) + strayX
      const waveY = 3 * Math.sin(0.18 * grain.x + 2 * seconds) + strayY
      drawPoint(
        grain.x + (end.x - grain.x) * way + sway * waveX, grain.y + (end.y - grain.y) * way + sway * waveY,
        0.9 + (dot.radius - 0.9) * way,
        ((hasGrain ? grain.alpha : 0) * (1 - way) + (hasDot ? end.alpha : 0) * way) * (1 - 0.25 * sway),
      )
    }
  }

  const step = (time: number) => {
    const isChanging = covered !== target
    if (isChanging || time - drawnAt >= restFrameMs) {
      const passed = drawnAt ? Math.min((time - drawnAt) / 1000, 0.05) : 0
      drawnAt = time
      seconds += passed
      if (isChanging) {
        speed += ((target ? 1 : -1) - speed) * (1 - Math.exp(-30 * passed))
        covered = clamp(covered + speed * passed / changeSeconds)
        if (covered === target) speed = 0
      }
      draw()
    }
    frame = covered === 0 && target === 0 ? 0 : window.requestAnimationFrame(step)
  }

  const wake = () => {
    if (isStill) {
      covered = target
      draw()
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
      dots = Array.from({ length: Math.round((cloud.width + 2 * fringe) * (cloud.height + 2 * fringe) * density / 100) }, () => makeDot(cloud.width, cloud.height))
    }
    draw()
  })
  observer.observe(canvas)
  wake()

  return {
    /** 过渡到一半时再切换，从当前的样子返回。 */
    toggle(isHidden: boolean) {
      const next = isHidden ? 1 : 0
      if (next === target) return
      if (covered === target && !isStill) trips = makeTrips(makeGrains(canvas, text), dots)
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
