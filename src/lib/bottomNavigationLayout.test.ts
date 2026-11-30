import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

describe('bottom navigation viewport anchor', () => {
  const css = readFileSync('src/App.css', 'utf8')
  const nav = css.match(/\.bottom-nav\s*\{([^}]+)\}/)![1]

  test('anchors from the viewport top, not the iOS bottom-fixed edge', () => {
    expect(nav).toMatch(/position:\s*fixed/)
    expect(nav).toContain('top: calc(100dvh / var(--app-zoom, 1))')
    expect(nav).toMatch(/bottom:\s*auto/)
    expect(nav).toContain('translate: 0 var(--bottom-nav-offset, -100%)')
  })

  test('keeps the safe area and independent tablet centering', () => {
    expect(nav).toContain('--bottom-nav-inset: var(--safe-bottom, 0px)')
    expect(nav).toContain('calc(var(--bottom-nav-inset) / var(--app-zoom, 1))')
    expect(css).toMatch(/\.bottom-nav\s*\{[^}]*width: 460px;[^}]*transform: translateX\(-50%\)/)
  })

  test('caps only the installed-app inset without removing its gesture space', () => {
    expect(css).toMatch(/@media \(display-mode: standalone\)\s*\{\s*\.bottom-nav\s*\{[^}]*--bottom-nav-inset: min\(var\(--safe-bottom, 0px\), 34px\)/)
    expect(nav).not.toContain('34px')
  })

  test('uses the full viewport only for installed demo tabs', () => {
    expect(css).toMatch(/@media \(max-width: 979px\) and \(display-mode: standalone\)\s*\{\s*\.app-shell--tab-layout\s*\{\s*height: calc\(100vh \/ var\(--app-zoom, 1\)\)/)
  })
})
