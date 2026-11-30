import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

export function MobileTabLayout({ children, navigation }: { children: ReactNode; navigation: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const flowLayout = (import.meta.env.VITE_MOBILE_TAB_LAYOUT_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'

  useLayoutEffect(() => {
    if (flowLayout && content.current) content.current.scrollTop = 0
  }, [flowLayout, pathname])

  return (
    <main className={`app-shell${flowLayout ? ' app-shell--tab-layout' : ''}`} style={flowLayout ? undefined : { paddingBottom: 72 }}>
      <div className="mobile-route-content" ref={content}>{children}</div>
      {navigation}
    </main>
  )
}
