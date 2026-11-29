import '@testing-library/jest-dom/vitest'
import { StrictMode, useEffect, useRef } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TerritoryCard } from '../../types'
import { getRegions, setRegionsFromDatabase } from '../../lib/regions'
import { AdminMobileZone } from './AdminMobileZone'

const card = (id: number, region: string, dong: string): TerritoryCard => ({
  id, region, area: dong, name: `${region} ${dong} 001`, type: '주택',
  buildings: 1, units: 1, completed: 0, regularVisits: 0, regularVisitPoints: [],
  progress: 0, assignedLeader: null, assignedUsers: [], status: '미배정',
})
const cards = [card(1, '화성시', '송동'), card(2, '처인구', '고림동')]
const originalRegions = getRegions()
beforeEach(() => setRegionsFromDatabase(['화성시', '처인구'].map((name, id) => ({
  id, name, city: '', sortOrder: id, nameZh: '', nameEn: '',
}))))
afterEach(() => setRegionsFromDatabase(originalRegions))
const props = {
  language: 'ko' as const, role: 'admin' as const, currentVisitor: 'Test', cards, buildings: [],
  onOpenMap: vi.fn(), onOpenAssignedMap: vi.fn(), onShowMapView: vi.fn(),
}

function Probe() {
  const location = useLocation()
  const renders = useRef(0)
  // Bound a deliberately reintroduced navigation loop during mutation testing.
  useEffect(() => {
    if (++renders.current > 40) throw new Error('Navigation did not settle')
  }, [location])
  return <output data-testid="location">{location.search}</output>
}
const path = (level: string, region: string, dong = '') => `/zone?${new URLSearchParams({
  level, region, ...(dong ? { dong } : {}), scope: 'all', groupCode: 'test-group',
})}`
function mount(entries: string[], initialIndex = entries.length - 1) {
  const router = createMemoryRouter([{
    path: '/zone', element: <><Probe /><AdminMobileZone {...props} /></>,
    errorElement: <div>Navigation failed</div>,
  }], { initialEntries: entries, initialIndex })
  render(<StrictMode><RouterProvider router={router} /></StrictMode>)
  return router
}
function expectDrill(level: string | null, region: string | null, dong: string | null) {
  const params = new URLSearchParams(screen.getByTestId('location').textContent ?? '')
  expect(params.get('level')).toBe(level)
  expect(params.get('region')).toBe(region)
  expect(params.get('dong')).toBe(dong)
  expect(params.get('scope')).toBe('all')
  expect(params.get('groupCode')).toBe('test-group')
}

test('external region navigation and browser back/forward settle without echoing the previous drill state', async () => {
  const router = mount([path('cards', '화성시', '송동')])
  await act(() => router.navigate(path('dongs', '처인구')))
  expectDrill('dongs', '처인구', null)
  expect(screen.getByRole('navigation')).toHaveTextContent('처인구')
  expect(screen.getByRole('navigation')).not.toHaveTextContent('송동')
  await act(() => router.navigate(-1))
  expectDrill('cards', '화성시', '송동')
  expect(screen.getByRole('navigation')).toHaveTextContent('송동')
  await act(() => router.navigate(1))
  expectDrill('dongs', '처인구', null)
})

test('a back-button update overlapping external region navigation cannot bounce between regions', async () => {
  const router = mount([path('cards', '화성시', '송동')])
  await act(async () => {
    screen.getByRole('button', { name: '뒤로', exact: true })
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await router.navigate(path('dongs', '처인구'))
  })
  expectDrill('dongs', '처인구', null)
  expect(screen.getByRole('navigation')).toHaveTextContent('처인구')
  expect(screen.getByRole('navigation')).not.toHaveTextContent('송동')
})

test('drill buttons replace history atomically and preserve scope/group', async () => {
  const router = mount(['/zone?scope=all&groupCode=test-group'])
  fireEvent.click(screen.getByText('처인구'))
  expectDrill('dongs', '처인구', null)
  fireEvent.click(screen.getByText('고림동'))
  expectDrill('cards', '처인구', '고림동')
  fireEvent.click(screen.getByRole('button', { name: '뒤로', exact: true }))
  expectDrill('dongs', '처인구', null)
  expect(within(screen.getByRole('navigation')).queryByText('고림동')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '뒤로', exact: true }))
  expectDrill(null, null, null)
  await act(() => router.navigate(-1))
  expectDrill(null, null, null)
})
