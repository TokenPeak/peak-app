import { NavProvider } from './NavProvider.tsx'
import { useNav } from './nav.tsx'
import { BlankScreen } from './screens/BlankScreen.tsx'
import { ConnectScreen } from './screens/ConnectScreen.tsx'
import { MeScreen } from './screens/MeScreen.tsx'
import { PayoutScreen } from './screens/PayoutScreen.tsx'
import { ReceiptScreen } from './screens/ReceiptScreen.tsx'
import { RulesScreen } from './screens/RulesScreen.tsx'
import './ui/peak.css'

function Shell() {
  const { screen } = useNav()
  if (screen.kind === 'connect') return <ConnectScreen />
  if (screen.kind === 'payout') return <PayoutScreen />
  if (screen.kind === 'rules') return <RulesScreen />
  if (screen.kind === 'receipt') return <ReceiptScreen />
  if (screen.tab === 'me') return <MeScreen />
  return <BlankScreen tab={screen.tab} />
}

export default function App() {
  return (
    <NavProvider>
      <Shell />
    </NavProvider>
  )
}
