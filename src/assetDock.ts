import { useEffect } from 'react'
import type { RefObject } from 'react'
import { playTap } from './telegram.ts'

/** 停在导航栏里时的大小，与 peak.css 的 --total-scale 和 .summit-change 相同：总值 38px → 17px，涨跌 14px → 11px。 */
const totalScale = 0.45
const changeScale = 0.8
/** 地址收起后只剩图标的宽度，以及图标与地址的间距。 */
const logoWidth = 45
const chipGap = 6
/** 数值与两侧按钮至少隔开这么多像素。 */
const gap = 6
/** 卡片与下方列表的间距。 */
const listGap = 8

/**
 * 数值停在导航栏里的位置。优先居中；碰到右侧按钮时左移；碰到地址时地址收起到只剩图标（isTight），仍放不下才缩小。
 * center 是导航栏的正中，chipRight 和 logoRight 是地址收起前后数值可以开始的位置，end 是数值最右可以到的位置。
 */
export function fitValue({ center, width, chipRight, logoRight, end }: Record<'center' | 'width' | 'chipRight' | 'logoRight' | 'end', number>) {
  const left = Math.min(center, end - width / 2) - width / 2
  const isTight = left < chipRight
  const start = isTight ? logoRight : chipRight
  const scale = Math.min(1, (end - start) / width)
  return { isTight, scale, shift: Math.max(left, start) + width * scale / 2 - center }
}

/** 卡片刚变到最小或恢复原来大小时为 true。在两端附近来回抖动只算一次；从一端直接跳到另一端（切换页面、回到顶部）不算。 */
export function makeArrival() {
  let end = 0
  let previous = 0
  return (progress: number) => {
    const isEnd = progress === 0 || progress === 1
    const isArrival = isEnd && progress !== end && previous > 0 && previous < 1
    if (isEnd) end = progress
    previous = progress
    return isArrival
  }
}

/**
 * 市场首页上滑时，资产卡缩小、模糊并淡出，总值和涨跌幅缩小后停在固定的导航栏里；下滑时原路返回（项目负责人 2026-12-25 的决定）。
 * 进度 --collapse 只由滚动位置决定，停在中途就停在对应的位置。到达两端时轻触一次。
 * 卡片区（.summit）固定在导航栏下面，移动、缩放和模糊都在 peak.css 里按进度计算，这里只量出随内容变化的宽度。
 */
export function useAssetDock(headRef: RefObject<HTMLElement | null>, cardRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const head = headRef.current
    const card = cardRef.current
    const view = card?.ownerDocument.defaultView
    if (!head || !card || !view) return
    const hasArrived = makeArrival()
    let progress = -1

    const getWidth = (selector: string) => card.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0
    const draw = () => {
      const { left, width } = head.getBoundingClientRect()
      const chip = head.firstElementChild?.getBoundingClientRect()
      const buttons = head.querySelector('.top-actions')?.getBoundingClientRect()
      if (!chip || !buttons) return
      const details = head.querySelector('.address-details')
      const chipWidth = details ? logoWidth + chipGap + details.scrollWidth : chip.width
      // 数值遮住时按粒子云的固定宽度算，位置不透露金额的位数。
      const cloud = card.querySelector('.summit-price [data-hidden]')
      const percentWidth = getWidth('.summit-change .spoiler-text > :first-child')
      const { isTight, scale, shift } = fitValue({
        center: left + width / 2,
        width: cloud ? parseFloat(view.getComputedStyle(cloud).getPropertyValue('--cloud-width')) * totalScale
          : Math.max(getWidth('.summit-price > *') * totalScale, percentWidth * changeScale, 1),
        chipRight: chip.left + chipWidth + gap,
        logoRight: chip.left + Math.min(chipWidth, logoWidth) + gap,
        end: buttons.left - gap,
      })
      for (const element of [head, card]) {
        element.style.setProperty('--collapse', String(progress))
        element.toggleAttribute('data-docked', progress > 0.5)
      }
      head.toggleAttribute('data-tight', isTight)
      head.style.setProperty('--chip-width', `${chipWidth}px`)
      card.style.setProperty('--shift', `${shift}px`)
      card.style.setProperty('--total-scale', String(totalScale * scale))
      // 导航栏里只留涨跌幅，涨跌额淡出后涨跌幅移到正中。
      card.style.setProperty('--center', `${(getWidth('.summit-change .spoiler-text') - percentWidth) / 2}px`)
    }

    const follow = () => {
      const next = Math.min(Math.max(view.scrollY / (card.offsetHeight + listGap), 0), 1)
      if (next === progress) return
      progress = next
      draw()
      if (hasArrived(progress)) playTap()
    }

    // 金额更新、切换显示方式或屏幕变宽时重新量宽度。
    const contentObserver = new MutationObserver(draw)
    const sizeObserver = new ResizeObserver(draw)
    follow()
    card.ownerDocument.addEventListener('scroll', follow, { passive: true })
    contentObserver.observe(card, { childList: true, characterData: true, subtree: true, attributeFilter: ['data-hidden'] })
    sizeObserver.observe(head)
    return () => {
      card.ownerDocument.removeEventListener('scroll', follow)
      contentObserver.disconnect()
      sizeObserver.disconnect()
    }
  }, [headRef, cardRef])
}
