import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { NavContext } from './nav.tsx'
import { screenFromHash, screenId } from './routes.ts'
import type { Screen, TabName } from './routes.ts'

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Screen[]>(() => [screenFromHash()])
  const screen = stack[stack.length - 1]

  useEffect(() => {
    const onHash = () => {
      const next = screenFromHash()
      setStack((current) => (screenId(current[current.length - 1]) === screenId(next) ? current : [next]))
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const value = useMemo(() => {
    const publish = (next: Screen[]) => {
      setStack(next)
      const hash = `#/${screenId(next[next.length - 1])}`
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash)
    }
    return {
      screen,
      push(next: Screen) {
        publish([...stack, next])
      },
      back() {
        publish(stack.length > 1 ? stack.slice(0, -1) : [{ kind: 'tab', tab: 'me' }])
      },
      tab(tab: TabName) {
        publish([{ kind: 'tab', tab }])
      },
    }
  }, [screen, stack])

  return <NavContext.Provider value={value}>{children}</NavContext.Provider>
}
