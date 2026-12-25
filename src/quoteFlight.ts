import { useEffect } from 'react'
import type { RefObject } from 'react'

type Motion = { value: number; speed: number }

// 回弹约超出 6%，0.25 秒左右停稳；跟手时落后手指约 0.04 秒。
const damping = 20
const frequency = 23
/** 标题栏离走势图上沿还有这么多像素时到位。 */
const endGap = 8
/** 价格与交易对名称至少隔开这么多像素。 */
const nameGap = 4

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

/**
 * 本轮走势上滑时，标题栏右侧像一条随页面上移的竖带：“5 分钟”标签向上移出，当前价格和涨跌（.round-quote）从下方移入；下滑时原路返回。
 * 只有上下移动，速度与页面相同；原处的价格留在页面里，自然滚进标题栏下面。交易对名称不动（项目负责人 2026-12-25 的决定）。
 * 进度只由滚动位置决定：从标题栏下沿碰到“当前价格”开始，到即将碰到走势图上沿为止，停在中途就停在对应的位置。
 * head 是标题栏，其余元素在同一页面里按类名查找。--range 是这段滚动距离，--collapse 是当前进度，回弹时略微超出 0 到 1，样式据此移动和淡入淡出。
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

    const getTop = (selector: string) => find(selector)?.getBoundingClientRect().top ?? 0
    const getRange = () => Math.max(getTop('.chart-area') - endGap - getTop('.price-label'), 1)
    const getEdge = () => head.getBoundingClientRect().bottom

    const draw = () => {
      for (const element of [head, find('.summary-countdown')]) element?.style.setProperty('--collapse', String(motion.value))
      head.style.setProperty('--range', `${getRange()}px`)
      // 屏幕太窄、价格会压住交易对名称时，价格移入的同时隐去名称；左边的图标仍可打开列表。
      const { right } = find('.round-side')?.getBoundingClientRect() ?? { right: 0 }
      const name = find('.round-name')?.getBoundingClientRect()
      head.toggleAttribute('data-tight', !!name && right - quote.offsetWidth < name.right + nameGap)
      const chip = find('.round-side .chip')
      if (chip) chip.style.visibility = motion.value > 0.5 ? 'hidden' : ''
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
      target = Math.min(Math.max((getEdge() - getTop('.price-label')) / getRange(), 0), 1)
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // 不移动：原处的价格一被标题栏盖住就直接换到标题栏里。
        motion = { value: getTop('.price-now') < getEdge() ? 1 : 0, speed: 0 }
        draw()
      } else if (!frame && motion.value !== target) {
        previousTime = 0
        frame = window.requestAnimationFrame(step)
      }
    }

    const { ownerDocument } = head
    // 数字变长或屏幕变宽时重新判断名称放不放得下。
    const observer = new ResizeObserver(draw)
    ownerDocument.addEventListener('scroll', follow, { passive: true })
    observer.observe(quote)
    observer.observe(head)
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
