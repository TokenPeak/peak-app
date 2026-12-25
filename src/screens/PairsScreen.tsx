import { NavBar, Phone } from '../ui/chrome.tsx'
import { PairPicker } from '../ui/PairPicker.tsx'
import { useNav } from '../nav.tsx'
import { translate } from '../language.ts'

export function PairsScreen() {
  const { back, push } = useNav()

  return (
    <Phone>
      <NavBar title={translate('common.selectPair')} onBack={back} />
      <PairPicker onPick={(pair) => push({ kind: 'round', phase: 'open', pair })} />
    </Phone>
  )
}
