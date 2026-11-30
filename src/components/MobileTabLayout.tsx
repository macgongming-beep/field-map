import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

export function MobileTabLayout({ children, navigation }: { children: ReactNode; navigation: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const demo = import.meta.env.VITE_DEMO_MODE === 'true'

  useLayoutEffect(() => {
    if (demo && content.current) content.current.scrollTop = 0
  }, [demo, pathname])

  return (
    <main className={`app-shell${demo ? ' app-shell--tab-layout' : ''}`} style={demo ? undefined : { paddingBottom: 72 }}>
      <div className="mobile-route-content" ref={content}>{children}</div>
      {navigation}
    </main>
  )
}
