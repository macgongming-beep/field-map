import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MobileLayoutDiagnostics } from './MobileLayoutDiagnostics'
import { readMobileLayoutDiagnostics } from '../lib/mobileLayoutDiagnostics'

afterEach(() => { cleanup(); document.body.innerHTML = ''; document.head.innerHTML = ''; vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function setup() {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  vi.stubGlobal('visualViewport', { height: 782, width: 390, offsetTop: 0, scale: 1 })
  document.head.innerHTML = '<meta name="field-map-build" content="20261130070730">'
  document.body.innerHTML = '<div id="root"><main class="app-shell app-shell--tab-layout"><div class="mobile-route-content">PRIVATE NAME AND ADDRESS</div><nav class="bottom-nav"></nav></main></div>'
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return { x: 0, y: 647, top: 647, bottom: 736, width: 390, height: 89, left: 0, right: 390, toJSON: () => ({}) }
  })
}

test('explicit inspection keeps independent viewport, navigation and inset measurements without page content', () => {
  setup()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<MobileLayoutDiagnostics />)
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  const nodes = document.querySelector('#root')!.childElementCount
  fireEvent.click(screen.getByRole('button', { name: '화면 점검' }))
  const report = (screen.getByRole('textbox') as HTMLTextAreaElement).value
  const parsed = JSON.parse(report)
  expect(parsed.build).toBe('20261130070730')
  expect(parsed.visual.height).toBe(782)
  expect(parsed.nav.bottom).toBe(736)
  expect(parsed.nav.height).toBe(89)
  expect(parsed.flowLayout).toBe(true)
  expect(parsed.standalone.media).toBe(true)
  expect(report).not.toContain('PRIVATE')
  expect(parsed).not.toHaveProperty('url')
  expect(parsed).not.toHaveProperty('user')
  expect(document.querySelector('#root')!.childElementCount).toBe(nodes)
  expect(fetch).not.toHaveBeenCalled()
})

test('copy contains the local report and denied clipboard selects it for manual copying', async () => {
  setup()
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'))
  vi.stubGlobal('navigator', { userAgent: 'iPhone OS 26_1 like Mac OS X', clipboard: { writeText } })
  render(<MobileLayoutDiagnostics />)
  fireEvent.click(screen.getByRole('button', { name: '화면 점검' }))
  const input = screen.getByRole('textbox') as HTMLTextAreaElement
  fireEvent.click(screen.getByRole('button', { name: '점검 결과 복사' }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(input.value))
  expect(await screen.findByRole('status')).toHaveTextContent('점검 결과를 복사했습니다')
  fireEvent.click(screen.getByRole('button', { name: '화면 점검' }))
  fireEvent.click(screen.getByRole('button', { name: '점검 결과 복사' }))
  await waitFor(() => expect(input.selectionEnd).toBe(input.value.length))
  expect(input.selectionStart).toBe(0)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('production renders nothing and does not inspect the DOM', () => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  const query = vi.spyOn(document, 'getElementById')
  const { container } = render(<MobileLayoutDiagnostics />)
  expect(container).toBeEmptyDOMElement()
  expect(readMobileLayoutDiagnostics()).toBeNull()
  expect(query).not.toHaveBeenCalled()
})
