import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

describe('bottom navigation viewport anchor', () => {
  const css = readFileSync('src/App.css', 'utf8')
  const nav = css.match(/\.bottom-nav\s*\{([^}]+)\}/)![1]

  test('anchors from the viewport top, not the iOS bottom-fixed edge', () => {
    expect(nav).toMatch(/position:\s*fixed/)
    expect(nav).toContain('top: calc(100dvh / var(--app-zoom, 1))')
    expect(nav).toMatch(/bottom:\s*auto/)
    expect(nav).toMatch(/translate:\s*0 -100%/)
  })

  test('keeps the safe area and independent tablet centering', () => {
    expect(nav).toContain('env(safe-area-inset-bottom)')
    expect(css).toMatch(/\.bottom-nav\s*\{[^}]*width: 460px;[^}]*transform: translateX\(-50%\)/)
  })
})
