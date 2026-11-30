import { type ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { testBoundary, testBuilding, testCard, territoryProps } from '../test/territoryFixture'
import { DesktopMap } from './DesktopMap'
import type { MapCanvas } from './MapCanvas'

const state = vi.hoisted(() => ({
  frames: [] as { buildings: number[]; boundaries: number[]; aggregates: string[] }[],
  subscribe: vi.fn(),
}))
vi.mock('../hooks/useTerritoryRealtime', () => ({ useTerritoryRealtime: (ids: number[]) => state.subscribe(ids) }))
vi.mock('./MapCanvas', () => ({ MapCanvas: (props: ComponentProps<typeof MapCanvas>) => {
  const frame = {
    buildings: props.buildings.map(building => building.id),
    boundaries: props.cardBoundaries.map(boundary => boundary.cardId),
    aggregates: (props.aggregateMarkers ?? []).map(marker => marker.id),
  }
  state.frames.push(frame)
  return <>
    <output data-testid="map-scope">{JSON.stringify(frame)}</output>
    <button onClick={() => props.onZoomChange?.(16)}>zoom close</button>
  </>
} }))

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_PERSONAL_MAP_RETENTION_ENABLED', 'true')
  vi.stubEnv('VITE_RECIPIENT_STORE_ENABLED', 'true')
  state.frames = []
  state.subscribe.mockClear()
})
afterEach(() => { cleanup(); vi.unstubAllEnvs() })

function mapProps(ids = [2]): ComponentProps<typeof DesktopMap> {
  return territoryProps({
    actualRole: 'user', currentVisitor: 'Me', focusedCardId: 1,
    cards: ids.map(id => testCard(id, `Region Area ${id}`, { assignedUsers: ['Me'] })),
    buildings: ids.map(id => testBuilding(id, id, `Building ${id}`)),
    cardBoundaries: ids.map(id => testBoundary(id, [37, 127, 38, 128])),
    serviceSessions: [], informalAssets: [], specialPeriods: [],
    eventRestaurantAssignments: [], calendarEvents: [],
  }) as unknown as ComponentProps<typeof DesktopMap>
}
const scope = () => JSON.parse(screen.getByTestId('map-scope').textContent!)
const emptyScope = { buildings: [], boundaries: [], aggregates: [] }

test('retained revoked focus stays empty from the first frame, including zoom and card list', () => {
  const props = mapProps()
  render(<MemoryRouter initialEntries={['/map?cardId=1']}><DesktopMap {...props} /></MemoryRouter>)
  expect(scope()).toEqual(emptyScope)
  fireEvent.click(screen.getByRole('button', { name: 'zoom close' }))
  fireEvent.click(screen.getByRole('button', { name: '구역 목록' }))
  expect(screen.queryByText('Region Area 2')).toBeNull()
  expect(state.frames.every(frame => JSON.stringify(frame) === JSON.stringify(emptyScope))).toBe(true)
  expect(state.subscribe.mock.calls.every(([ids]) => ids.length === 0)).toBe(true)
  expect(props.cards.map(card => card.id)).toEqual([2])
  expect(props.buildings.map(building => building.id)).toEqual([2])
})

test('retained focus becomes empty on revocation and recovers when its card returns', () => {
  const renderMap = (props: ComponentProps<typeof DesktopMap>) =>
    <MemoryRouter initialEntries={['/map?cardId=1']}><DesktopMap {...props} /></MemoryRouter>
  const props = mapProps([1, 2])
  const view = render(renderMap(props))
  fireEvent.click(screen.getByRole('button', { name: 'zoom close' }))
  expect(scope().buildings).toContain(1)
  state.frames = []
  // Even a sibling slice that still contains old buildings must not widen the target.
  view.rerender(renderMap({ ...props, cards: props.cards.filter(card => card.id !== 1) }))
  expect(scope()).toEqual(emptyScope)
  expect(state.frames.every(frame => JSON.stringify(frame) === JSON.stringify(emptyScope))).toBe(true)
  view.rerender(renderMap(props))
  expect(scope().buildings).toContain(1)
  expect(scope().boundaries).toContain(1)
})

test.each([
  { label: 'retention disabled', flag: 'false' },
  { label: 'recipient store disabled', recipient: 'false' },
  { label: 'administrator', role: 'admin' },
  { label: 'leader', role: 'leader' },
  { label: 'developer', role: 'developer' },
  { label: 'general map', path: '/map' },
  { label: 'unknown option', path: '/map?cardId=1&unknown=1' },
  { label: 'duplicate target', path: '/map?cardId=1&cardId=1' },
  { label: 'mixed target', path: '/map?cardId=1&buildingId=2' },
  { label: 'malformed target', path: '/map?cardId=invalid' },
  { label: 'informal target', path: '/map?informalId=1' },
  { label: 'other route', path: '/zone?cardId=1' },
  { label: 'no focused prop', focused: null },
])('preserves missing-focus fallback for $label', ({ flag, recipient, role, path, focused }) => {
  if (flag) vi.stubEnv('VITE_PERSONAL_MAP_RETENTION_ENABLED', flag)
  if (recipient) vi.stubEnv('VITE_RECIPIENT_STORE_ENABLED', recipient)
  const props = mapProps()
  if (role) props.actualRole = role as ComponentProps<typeof DesktopMap>['actualRole']
  if (focused === null) props.focusedCardId = null
  render(<MemoryRouter initialEntries={[path ?? '/map?cardId=1']}><DesktopMap {...props} /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'zoom close' }))
  expect(scope().buildings).toEqual([2])
  expect(scope().boundaries).toEqual([2])
})
