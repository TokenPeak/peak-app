import { useEffect } from 'react'
import type { RefObject } from 'react'

type Motion = { value: number; speed: number }

// 回弹约超出 6%，0.25 秒左右停稳；跟手时落后手指约 0.04 秒。
const damping = 20
const frequency = 23
/** 标题栏离走势图上沿还有这么多像素时到位。 */
const endGap = 8

/** 欠阻尼弹簧的精确解：越过目标一点再弹回，目标中途改变也不会顿挫，结果与帧率无关。 */
export function spring({ value, speed }: Motion, target: number, seconds: number): Motion {
  const gap = value - target
  const swing = (speed + damping * gap) / frequency
  const decay = Math.exp(-damping * seconds)
  const cos = Math.cos(frequency * seconds)
  const sin = Math.sin(frequency * seconds)
  return {
    value: target + decay * (gap * cos + swing * sin),
    speed: decay * ((swing * frequency - damping * gap) * cos - (gap * frequency + damping * swing) * sin),
  }
}

/** 0 到 1 之间按 curve 走，之外直线延伸，保留回弹。 */
function bend(progress: number, curve: (progress: number) => number) {
  return progress > 0 && progress < 1 ? curve(progress) : progress
}

/**
 * 本轮走势上滑时，当前价格和涨跌从原位飞到固定标题栏的右侧（.round-quote），下滑时飞回。head 是标题栏，其余元素在同一页面里按类名查找。
 * 进度只由滚动位置决定：从标题栏下沿碰到“当前价格”开始，到即将碰到走势图上沿为止，停在中途就停在对应的位置（项目负责人 2026-12-25 的决定）；--collapse 为当前进度，标题栏的标签和两处倒计时据此淡入淡出。
 * 飞行的是标题栏里的一份副本：停稳后不依赖脚本跟随滚动，不会抖动。离开原位期间（data-quote-away）原处的文字透明，读屏仍读原处。
 */
export function useQuoteFlight(headRef: RefObject<HTMLElement | null>, isEnabled: boolean) {
  useEffect(() => {
    const head = headRef.current
    const page = head?.parentElement
    const quote = head?.querySelector<HTMLElement>('.round-quote')
    if (!isEnabled || !head || !page || !quote) return
    const find = (selector: string) => page.querySelector<HTMLElement>(selector)
    let motion: Motion = { value: 0, speed: 0 }
    let target = 0
    let frame = 0
    let previousTime = 0

    const getEdge = () => head.getBoundingClientRect().bottom
    const getTop = (selector: string) => find(selector)?.getBoundingClientRect().top ?? 0
    const getProgress = () => {
      const start = getTop('.price-label')
      const end = getTop('.chart-area') - endGap
      return end > start ? Math.min(Math.max((getEdge() - start) / (end - start), 0), 1) : 0
    }

    /** 按右边缘先横移、后上升，从交易对名称的下方、走势图的上方绕过去。原处滚进标题栏下面以后，起点停在标题栏下沿。 */
    const fly = (row: HTMLElement | null, origin: HTMLElement | null, isScaled: boolean) => {
      if (!row) return
      const progress = motion.value
      row.style.transform = ''
      if (!origin || progress === 1) return
      const from = origin.getBoundingClientRect()
      const to = row.getBoundingClientRect()
      const hidden = Math.max(getEdge() - getTop('.price-label'), 0)
      const x = (from.left + (isScaled ? from.width : to.width) - to.right) * (1 - bend(progress, (value) => 1 - (1 - value) ** 3))
      const y = (from.top + hidden + from.height / 2 - to.top - to.height / 2) * (1 - bend(progress, (value) => value ** 1.25))
      const scale = isScaled && to.width > 0 ? 1 + (from.width / to.width - 1) * (1 - progress) : 1
      row.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
    }

    const draw = () => {
      const progress = motion.value
      page.toggleAttribute('data-quote-away', progress !== 0)
      for (const element of [head, find('.countdown'), find('.summary-countdown')]) element?.style.setProperty('--collapse', String(progress))
      // 交易对名称让出副本实际占用的宽度。
      head.style.setProperty('--quote-width', `${quote.offsetWidth}px`)
      const chip = find('.round-side .chip')
      if (chip) chip.style.visibility = progress > 0.5 ? 'hidden' : ''
      fly(quote.querySelector('b'), find('.price-now'), true)
      fly(quote.querySelector('small'), find('.price-change'), false)
    }

    const step = (time: number) => {
      const seconds = previousTime ? Math.min((time - previousTime) / 1000, 0.05) : 1 / 60
      previousTime = time
      motion = spring(motion, target, seconds)
      if (Math.abs(motion.value - target) < 0.001 && Math.abs(motion.speed) < 0.02) {
        motion = { value: target, speed: 0 }
        frame = 0
      } else frame = window.requestAnimationFrame(step)
      draw()
    }

    const follow = () => {
      target = getProgress()
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // 不飞行：原处的价格一被标题栏盖住就直接换到标题栏里。
        motion = { value: getTop('.price-now') < getEdge() ? 1 : 0, speed: 0 }
        draw()
      } else if (!frame && motion.value !== target) {
        previousTime = 0
        frame = window.requestAnimationFrame(step)
      }
    }

    const { ownerDocument } = head
    const observer = new ResizeObserver(draw)
    ownerDocument.addEventListener('scroll', follow, { passive: true })
    observer.observe(quote)
    follow()
    return () => {
      ownerDocument.removeEventListener('scroll', follow)
      observer.disconnect()
      window.cancelAnimationFrame(frame)
      motion = { value: 0, speed: 0 }
      draw()
    }
  }, [headRef, isEnabled])
}
