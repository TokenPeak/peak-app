import { createContext, useContext } from 'react'
import type { Screen, TabName } from './routes.ts'

type NavValue = {
  screen: Screen
  push: (screen: Screen) => void
  back: () => void
  tab: (tab: TabName) => void
}

export const NavContext = createContext<NavValue | null>(null)

export function useNav() {
  const value = useContext(NavContext)
  if (!value) throw new Error('useNav must be used inside NavProvider')
  return value
}
