import { NavBar, Phone } from '../ui/chrome.tsx'
import { PairPicker } from '../ui/PairPicker.tsx'
import { useNav } from '../nav.tsx'

export function PairsScreen() {
  const { back, push } = useNav()

  return (
    <Phone>
      <NavBar title="选择交易对" onBack={back} />
      <PairPicker onPick={(pair) => push({ kind: 'round', phase: 'open', pair })} />
    </Phone>
  )
}
