import { Phone, TabBar } from '../ui/chrome.tsx'
import type { TabName } from '../nav.tsx'

export function BlankScreen({ tab }: { tab: TabName }) {
  return (
    <Phone dock={<TabBar current={tab} />}>
      <div className="phone-body" />
    </Phone>
  )
}
