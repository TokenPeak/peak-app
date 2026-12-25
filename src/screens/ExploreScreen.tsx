import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { UIEvent } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Phone, TabBar } from '../ui/chrome.tsx'
import type { TextKey } from '../language.ts'
import { useNav } from '../nav.tsx'
import { translate } from '../language.ts'

type Topic = {
  id: 'learn' | 'guide' | 'news'
  title: TextKey
  banner: TextKey
  summary: TextKey
  thumb: string
  visual: string
  caret: string
}

// Figma 探索（242:4984、242:5016、242:5047）：轮播横幅与活动列表共用三个主题。
const topics: Topic[] = [
  {
    id: 'learn',
    title: 'explore.learn',
    banner: 'explore.learnBanner',
    summary: 'explore.learnSummary',
    thumb: assets.exploreLearnThumb,
    visual: assets.exploreLearnVisual,
    caret: assets.iconCaretRightWhite,
  },
  {
    id: 'guide',
    title: 'explore.guide',
    banner: 'explore.guideBanner',
    summary: 'explore.guideSummary',
    thumb: assets.exploreGuideThumb,
    visual: assets.exploreGuideVisual,
    caret: assets.iconCaretRightActive,
  },
  {
    id: 'news',
    title: 'explore.news',
    banner: 'explore.newsBanner',
    summary: 'explore.newsSummary',
    thumb: assets.exploreNewsThumb,
    visual: assets.exploreNewsVisual,
    caret: assets.iconExternalWhite,
  },
]

// 轮播两端各多放一张副本，自动播放和滑动时首尾相接；副本只用于过渡，不可点也不被读屏读出。
const slides = [topics[topics.length - 1], ...topics, topics[0]]
const autoplayDelay = 8000

function Banner({ topic, isCopy, onOpen }: { topic: Topic; isCopy: boolean; onOpen?: () => void }) {
  const body = (
    <>
      <img className="explore-visual" src={topic.visual} alt="" width={190} height={146} />
      <span className="explore-copy">
        <span className="explore-title">
          {translate(topic.title)}
          <span className="explore-mark">
            <Icon src={topic.caret} size={topic.id === 'news' ? 20 : 22} />
          </span>
        </span>
        <span className="explore-note">{translate(topic.banner)}</span>
      </span>
    </>
  )
  const className = `explore-slide ${topic.id}`
  return onOpen ? (
    <button type="button" className={className} inert={isCopy} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className={className} inert={isCopy}>{body}</div>
  )
}

function ActivityRow({ topic, onOpen }: { topic: Topic; onOpen?: () => void }) {
  const isExternal = topic.id === 'news'
  const body = (
    <>
      <img className="activity-thumb" src={topic.thumb} alt="" width={68} height={68} />
      <span className="activity-text">
        <b>{translate(topic.title)}</b>
        <small>{translate(topic.summary)}</small>
      </span>
      <span className="activity-mark">
        <Icon src={isExternal ? assets.iconExternalInk : assets.iconCaretRightInk} size={isExternal ? 20 : 22} />
      </span>
    </>
  )
  return onOpen ? (
    <button type="button" className="activity-row" onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className="activity-row">{body}</div>
  )
}

export function ExploreScreen() {
  const { push } = useNav()
  // 社区资讯在设计中是外链，但只有 example.com 占位，地址确定前横幅和列表行不可点。
  function openTopic({ id }: Topic) {
    return id === 'news' ? undefined : () => push({ kind: id })
  }
  const track = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(0)
  const [isTouched, setIsTouched] = useState(false)

  // position 是 slides 中的位置，第一张真实横幅在 1。
  function showSlide(position: number) {
    const element = track.current
    if (!element) return
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    element.scrollTo({ left: position * element.clientWidth, behavior })
  }

  useLayoutEffect(() => {
    if (track.current) track.current.scrollLeft = track.current.clientWidth
  }, [])

  // 每次换页或松手后重新计时；手指按住、鼠标悬停、键盘聚焦或系统要求减少动态效果时不自动播放。
  useEffect(() => {
    if (isTouched || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const canHover = window.matchMedia('(hover: hover)').matches
    const timer = setInterval(() => {
      const carousel = track.current?.parentElement
      if (!carousel || carousel.querySelector(':focus-visible') || (canHover && carousel.matches(':hover'))) return
      showSlide(current + 2)
    }, autoplayDelay)
    return () => clearInterval(timer)
  }, [current, isTouched])

  // 指示点随滚动位置更新；停到副本上时，不带动画地换到对应的真实横幅。
  function syncSlide({ currentTarget: element }: UIEvent<HTMLDivElement>) {
    const { width } = element.getBoundingClientRect()
    const position = element.scrollLeft / width
    setCurrent((Math.round(position) - 1 + topics.length) % topics.length)
    if (element.scrollLeft <= 1) element.scrollLeft = topics.length * width
    else if (element.scrollLeft >= (topics.length + 1) * width - 1) element.scrollLeft = width
  }

  return (
    <Phone dock={<TabBar current="explore" />}>
      <header className="topbar explore-top">
        <h1>{translate('tab.explore')}</h1>
      </header>
      <div className="phone-body">
        <section
          className={`explore-carousel ${topics[current].id}`}
          aria-label={translate('explore.featured')}
          onTouchStart={() => setIsTouched(true)}
          onTouchEnd={() => setIsTouched(false)}
          onTouchCancel={() => setIsTouched(false)}
        >
          <div className="explore-track" ref={track} onScroll={syncSlide}>
            {slides.map((topic, position) => (
              <Banner
                key={position}
                topic={topic}
                isCopy={position === 0 || position > topics.length}
                onOpen={openTopic(topic)}
              />
            ))}
          </div>
          <button
            type="button"
            className="explore-dots"
            aria-label={translate('explore.nextBanner', { current: current + 1, count: topics.length })}
            onClick={() => showSlide(current + 2)}
          >
            {topics.map((topic, index) => (
              <span key={topic.id} className={index === current ? 'current' : undefined} />
            ))}
          </button>
        </section>
        <h2 className="explore-heading">{translate('explore.events')}</h2>
        <section className="activity-list" aria-label={translate('explore.events')}>
          {topics.map((topic, index) => (
            <div key={topic.id}>
              {index > 0 && <div className="activity-divider" />}
              <ActivityRow topic={topic} onOpen={openTopic(topic)} />
            </div>
          ))}
        </section>
      </div>
    </Phone>
  )
}
