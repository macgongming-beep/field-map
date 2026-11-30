import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { MobileTabLayout } from './MobileTabLayout'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

function Fixture() {
  const navigate = useNavigate()
  return <MobileTabLayout navigation={<nav><button onClick={() => navigate('/zone')}>Zone</button><button onClick={() => navigate('/settings?tab=other')}>Filter</button></nav>}>
    <input aria-label="Draft" defaultValue="Keep me" />
  </MobileTabLayout>
}

test.each([
  ['true', undefined], ['false', 'true'], ['true', 'true'],
])('enabled layout separates scrolling without remounting inputs (demo=%s, flag=%s)', (demo, flag) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_MOBILE_TAB_LAYOUT_ENABLED', flag)
  const { container } = render(<MemoryRouter initialEntries={['/settings']}><Fixture /></MemoryRouter>)
  const main = screen.getByRole('main')
  const content = container.querySelector('.mobile-route-content')!
  expect(main).toHaveClass('app-shell--tab-layout')
  expect(screen.getByRole('navigation').parentElement).toBe(main)
  expect(content.contains(screen.getByRole('navigation'))).toBe(false)
  content.scrollTop = 400
  fireEvent.click(screen.getByText('Filter'))
  expect(content.scrollTop).toBe(400)
  const input = screen.getByLabelText('Draft')
  fireEvent.change(input, { target: { value: 'Unsaved draft' } })
  fireEvent.click(screen.getByText('Zone'))
  expect(content.scrollTop).toBe(0)
  expect(screen.getByLabelText('Draft')).toBe(input)
  expect(input).toHaveValue('Unsaved draft')
})

test.each([
  ['false', undefined], ['false', 'false'], ['true', 'false'],
])('disabled layout retains document scrolling (demo=%s, flag=%s)', (demo, flag) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_MOBILE_TAB_LAYOUT_ENABLED', flag)
  const { container } = render(<MemoryRouter initialEntries={['/settings']}><Fixture /></MemoryRouter>)
  expect(screen.getByRole('main')).not.toHaveClass('app-shell--tab-layout')
  expect(screen.getByRole('main')).toHaveStyle({ paddingBottom: '72px' })
  const content = container.querySelector('.mobile-route-content')!
  content.scrollTop = 400
  fireEvent.click(screen.getByText('Zone'))
  expect(content.scrollTop).toBe(400)
})
