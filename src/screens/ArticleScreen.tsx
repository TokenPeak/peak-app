import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { BackButton, Phone } from '../ui/chrome.tsx'
import type { TextKey } from '../language.ts'
import { useNav } from '../nav.tsx'
import { translate, translateNodes } from '../language.ts'

type Article = {
  title: TextKey
  intro: TextKey
  cover: string
  lead: Record<'heading' | 'text' | 'focus', TextKey>
  steps: { heading: TextKey; items: TextKey[] }
  quote: TextKey
  hasNewsLink?: boolean
}

// Figma 04 探索与活动 V2：活动详情 / 市场入门 `209:3704`、活动参与指南 `209:3753`。
const articles: Record<'learn' | 'guide', Article> = {
  learn: {
    title: 'explore.learn',
    intro: 'article.learnIntro',
    cover: assets.exploreLearnCover,
    lead: {
      heading: 'article.learnLeadHeading',
      text: 'article.learnLead',
      focus: 'article.learnFocus',
    },
    steps: {
      heading: 'article.learnStepsHeading',
      items: ['article.learnStep1', 'article.learnStep2', 'article.learnStep3'],
    },
    quote: 'article.learnQuote',
  },
  guide: {
    title: 'explore.guide',
    intro: 'article.guideIntro',
    cover: assets.exploreGuideCover,
    lead: {
      heading: 'article.guideLeadHeading',
      text: 'article.guideLead',
      focus: 'article.guideFocus',
    },
    steps: {
      heading: 'article.guideStepsHeading',
      items: ['article.guideStep1', 'article.guideStep2', 'article.guideStep3'],
    },
    quote: 'article.guideQuote',
    hasNewsLink: true,
  },
}

export function ArticleScreen({ id }: { id: 'learn' | 'guide' }) {
  const { back } = useNav()
  const article = articles[id]

  return (
    <Phone>
      <header className="topbar topbar-nav article-nav">
        <BackButton onClick={back} />
        <p className="screen-title">{translate('article.title')}</p>
        <div className="icon-button" />
      </header>
      <main className="phone-body article">
        <hgroup>
          <h1>{translate(article.title)}</h1>
          <p>{translate(article.intro)}</p>
        </hgroup>
        <img className="article-cover" src={article.cover} alt="" width={358} height={128} />
        <hr />
        <section>
          <h2>{translate(article.lead.heading)}</h2>
          <p>
            {translateNodes(article.lead.text, { focus: <b>{translate(article.lead.focus)}</b> })}
          </p>
        </section>
        <section>
          <h2>{translate(article.steps.heading)}</h2>
          <ol>
            {article.steps.items.map((item) => (
              <li key={item}>{translate(item)}</li>
            ))}
          </ol>
        </section>
        <blockquote>{translate(article.quote)}</blockquote>
        {/* 设计中为社区资讯外链，只有 example.com 占位；地址确定前不可点。 */}
        {article.hasNewsLink && (
          <p className="article-link">
            {translate('article.readNews')}
            <span className="article-link-mark">
              <Icon src={assets.iconExternalBrand} size={20} />
            </span>
          </p>
        )}
      </main>
    </Phone>
  )
}
