import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

describe('bottom navigation viewport anchor', () => {
  const css = readFileSync('src/App.css', 'utf8')
  const nav = css.match(/\.bottom-nav\s*\{([^}]+)\}/)![1]

  test('keeps the original fixed fallback without obsolete viewport translation', () => {
    expect(nav).toMatch(/position:\s*fixed/)
    expect(nav).toMatch(/bottom:\s*0/)
    expect(nav).not.toMatch(/^\s*(top|translate):/m)
    expect(css).not.toContain('--bottom-nav-offset')
  })

  test('keeps the safe area and independent tablet centering', () => {
    expect(nav).toContain('calc(var(--safe-bottom, 0px) / var(--app-zoom, 1))')
    expect(css).toMatch(/\.bottom-nav\s*\{[^}]*width: 460px;[^}]*transform: translateX\(-50%\)/)
  })

  test('preserves native gesture space rather than capping it at a guessed size', () => {
    expect(css).not.toContain('--bottom-nav-inset')
    expect(nav).not.toContain('34px')
  })

  test('uses the full viewport only for installed demo tabs', () => {
    expect(css).toMatch(/@media \(max-width: 979px\) and \(display-mode: standalone\)\s*\{\s*\.app-shell--tab-layout\s*\{\s*height: calc\(100vh \/ var\(--app-zoom, 1\)\)/)
  })
})
