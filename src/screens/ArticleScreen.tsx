import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { BackButton, Phone } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'

type Article = {
  title: string
  intro: string
  cover: string
  lead: { heading: string; before: string; strong: string; after: string }
  steps: { heading: string; items: string[] }
  quote: string
  hasNewsLink?: boolean
}

// Figma 04 探索与活动 V2：活动详情 / 市场入门 `209:3704`、活动参与指南 `209:3753`。
const articles: Record<'learn' | 'guide', Article> = {
  learn: {
    title: '市场入门',
    intro: '认识行情、目标价和结算之间的关系。',
    cover: assets.exploreLearnCover,
    lead: {
      heading: '从当前价格开始',
      before: '打开一个交易对，先看',
      strong: '当前价格',
      after: '，再用本轮目标价作比较。价格图表可以帮助你理解一轮内的走势。',
    },
    steps: {
      heading: '读懂一轮的三个节点',
      items: ['开盘后，在走势页查看本轮目标价。', '封盘时，查看本轮状态是否已变化。', '结算后，查阅结束价与结算结果。'],
    },
    quote: '市场页面上的价格与时间会随轮期更新。',
  },
  guide: {
    title: '活动参与指南',
    intro: '在浏览活动时，快速找到参与条件和相关资讯。',
    cover: assets.exploreGuideCover,
    lead: {
      heading: '先阅读活动说明',
      before: '点开感兴趣的活动，先阅读',
      strong: '参与条件',
      after: '，再查看有没有需要提前准备的资料。',
    },
    steps: {
      heading: '了解参与步骤',
      items: ['从探索选择想了解的活动。', '阅读活动说明与相关规则。', '需要了解社区动态时，打开相关资讯。'],
    },
    quote: '具体时间与参与条件以活动详情为准。',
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
        <p className="screen-title">活动详情</p>
        <div className="icon-button" />
      </header>
      <main className="phone-body article">
        <hgroup>
          <h1>{article.title}</h1>
          <p>{article.intro}</p>
        </hgroup>
        <img className="article-cover" src={article.cover} alt="" width={358} height={128} />
        <hr />
        <section>
          <h2>{article.lead.heading}</h2>
          <p>
            {article.lead.before}
            <b>{article.lead.strong}</b>
            {article.lead.after}
          </p>
        </section>
        <section>
          <h2>{article.steps.heading}</h2>
          <ol>
            {article.steps.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        </section>
        <blockquote>{article.quote}</blockquote>
        {/* 设计中为社区资讯外链，只有 example.com 占位；地址确定前不可点。 */}
        {article.hasNewsLink && (
          <p className="article-link">
            阅读社区资讯
            <span className="article-link-mark">
              <Icon src={assets.iconExternalBrand} size={20} />
            </span>
          </p>
        )}
      </main>
    </Phone>
  )
}
