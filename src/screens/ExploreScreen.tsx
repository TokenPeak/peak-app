import { useRef, useState } from 'react'
import type { UIEvent } from 'react'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Phone, TabBar } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'

type Topic = {
  id: 'learn' | 'guide' | 'news'
  title: string
  banner: string
  summary: string
  thumb: string
  visual: string
  caret: string
}

// Figma 04 探索与活动 V2：轮播横幅与活动列表共用三个主题。
const topics: Topic[] = [
  {
    id: 'learn',
    title: '市场入门',
    banner: '看懂行情、轮期与结算',
    summary: '认识当前价、目标价与结算状态。',
    thumb: assets.exploreLearnThumb,
    visual: assets.exploreLearnVisual,
    caret: assets.iconCaretRightWhite,
  },
  {
    id: 'guide',
    title: '活动参与指南',
    banner: '从活动说明找到参与路径',
    summary: '了解参与流程与注意事项。',
    thumb: assets.exploreGuideThumb,
    visual: assets.exploreGuideVisual,
    caret: assets.iconCaretRightActive,
  },
  {
    id: 'news',
    title: '社区资讯',
    banner: '浏览社区公告与活动动态',
    summary: '在浏览器中阅读社区资讯。',
    thumb: assets.exploreNewsThumb,
    visual: assets.exploreNewsVisual,
    caret: assets.iconExternalWhite,
  },
]

function Banner({ topic, onOpen }: { topic: Topic; onOpen?: () => void }) {
  const body = (
    <>
      <img className="explore-visual" src={topic.visual} alt="" width={190} height={146} />
      <span className="explore-copy">
        <span className="explore-title">
          {topic.title}
          <span className="explore-mark">
            <Icon src={topic.caret} size={topic.id === 'news' ? 20 : 22} />
          </span>
        </span>
        <span className="explore-note">{topic.banner}</span>
      </span>
    </>
  )
  const className = `explore-slide ${topic.id}`
  return onOpen ? (
    <button type="button" className={className} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  )
}

function ActivityRow({ topic, onOpen }: { topic: Topic; onOpen?: () => void }) {
  const isExternal = topic.id === 'news'
  const body = (
    <>
      <img className="activity-thumb" src={topic.thumb} alt="" width={68} height={68} />
      <span className="activity-text">
        <b>{topic.title}</b>
        <small>{topic.summary}</small>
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

  function showSlide(index: number) {
    const element = track.current
    if (!element) return
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    element.scrollTo({ left: index * element.clientWidth, behavior })
  }

  // 横幅可左右滑动（原型为拖动切换），分页点随滚动位置更新。
  function syncSlide(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget
    setCurrent(Math.round(element.scrollLeft / element.clientWidth))
  }

  return (
    <Phone dock={<TabBar current="explore" />}>
      <header className="topbar explore-top">
        <h1>探索</h1>
      </header>
      <div className="phone-body">
        <section className={`explore-carousel ${topics[current]?.id ?? ''}`} aria-label="推荐">
          <div className="explore-track" ref={track} onScroll={syncSlide}>
            {topics.map((topic) => (
              <Banner key={topic.id} topic={topic} onOpen={openTopic(topic)} />
            ))}
          </div>
          <div className="explore-dots">
            {topics.map((topic, index) => (
              <button
                key={topic.id}
                type="button"
                aria-label={`切换到 ${topic.title}`}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => showSlide(index)}
              />
            ))}
          </div>
        </section>
        <h2 className="explore-heading">活动</h2>
        <section className="activity-list" aria-label="活动">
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
