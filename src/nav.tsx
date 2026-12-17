import { createContext, useContext } from 'react'

export type TabName = 'market' | 'orders' | 'me'

export type Screen =
  | { kind: 'tab'; tab: TabName }
  | { kind: 'connect' }
  | { kind: 'payout' }
  | { kind: 'rules' }
  | { kind: 'receipt' }

type NavValue = {
  screen: Screen
  push: (screen: Screen) => void
  back: () => void
  tab: (tab: TabName) => void
}

export const NavContext = createContext<NavValue | null>(null)

export function screenId(screen: Screen) {
  return screen.kind === 'tab' ? screen.tab : screen.kind
}

export function screenFromHash(): Screen {
  const id = window.location.hash.replace(/^#\/?/, '')
  if (id === 'orders' || id === 'me' || id === 'market') return { kind: 'tab', tab: id }
  if (id === 'connect' || id === 'payout' || id === 'rules' || id === 'receipt') return { kind: id }
  return { kind: 'tab', tab: 'market' }
}

export function useNav() {
  const value = useContext(NavContext)
  if (!value) throw new Error('useNav must be used inside NavProvider')
  return value
}
