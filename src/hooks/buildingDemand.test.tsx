import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildingDemandForRoute, BuildingDetailContext, CALENDAR_BUILDING_COLUMNS, ZONE_BUILDING_COLUMNS, MAP_BUILDING_COLUMNS, toZoneBuilding, type BuildingDemand } from './buildingDemand'
import { buildSharedAssignmentTeams } from '../components/admin/sharedAssignmentTeams'
import { getBuildingStatus } from '../utils/mapUtils'
import { buildingHasUsage, scopeBuildingToUsage } from '../utils/unitUsage'
import type { CalendarEvent, EventRestaurantAssignment } from '../types'
import { BuildingDetailGate } from '../components/BuildingDetailGate'
import { toBuilding, type RawBuilding } from './storeTransforms'
import { useStore } from './useStore'

const state = vi.hoisted(() => ({
  reads: [] as { table: string; columns: string }[],
  writes: [] as string[],
  rows: [] as RawBuilding[], changed: vi.fn(), summaries: vi.fn(), rpc: vi.fn(),
  buildingResponse: null as null | Promise<{ data: RawBuilding[]; error: unknown }>,
  historyResponse: null as null | Promise<{ data: unknown[]; error: unknown }>,
  regionResponse: null as null | Promise<{ data: unknown[]; error: unknown }>,
  cardError: false,
}))
vi.mock('../lib/cardSummaries', () => ({ fetchCardSummaries: state.summaries }))
vi.mock('./territorySync', () => ({
  fetchChangedBuildings: state.changed, fetchTerritoryClock: async () => '2026-11-13T10:00:00Z',
  fetchBuildingRecoveryIndex: async () => ({ signals: [], ids: state.rows.map(b => b.id) }),
}))
vi.mock('../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => state.rpc(...args),
  from: (table: string) => {
    const query: Record<string, unknown> = {}
    let columns = '', offset = 0, limit = 1000, writing = false, lookup = false
    for (const name of ['order', 'eq', 'in', 'is', 'gte', 'lte', 'neq']) query[name] = () => query
    query.select = (value: string) => { columns = value; return query }
    query.range = (start: number, end: number) => { offset = start; limit = end - start + 1; return query }
    query.limit = () => { lookup = true; return query }
    for (const name of ['insert', 'update', 'upsert', 'delete']) query[name] = () => { writing = true; return query }
    query.then = async (resolve: (value: unknown) => void) => {
      if (writing) { state.writes.push(table); return resolve({ data: [{ id: 1 }], error: null }) }
      state.reads.push({ table, columns })
      if (table === 'territory_regions' && state.regionResponse) {
        const response = state.regionResponse; state.regionResponse = null
        return resolve(await response)
      }
      if (table === 'visit_histories' && state.historyResponse) {
        const response = state.historyResponse; state.historyResponse = null
        return resolve(await response)
      }
      if (table === 'buildings' && state.buildingResponse) {
        const response = state.buildingResponse; state.buildingResponse = null
        return resolve(await response)
      }
      if (table === 'buildings') return resolve({ data: structuredClone(state.rows.slice(offset, offset + limit)), error: null })
      if (table === 'units') return resolve({ data: state.rows.flatMap(b => b.units), error: null })
      if (table === 'cards') return resolve({ data: [{ id: 1, name: 'card', card_assignments: [] }, { id: 2, name: 'other', card_assignments: [] }], error: state.cardError ? new Error('cards offline') : null })
      return resolve({ data: lookup ? [] : [], error: null })
    }
    return query
  },
} }))

const raw = (id = 1, cardId = 1): RawBuilding => ({
  id, card_id: cardId, name: `Building ${id}`, address: 'address', lat: 37, lng: 127,
  type: '주택', warning: false, memo: 'building private memo', units_surveyed: true,
  units: [{ id: id * 10, building_id: id, number: '101', status: '미방문', is_chinese: true,
    memo: 'saved unit memo', regular_visits: [] }],
})
const buildingReads = () => state.reads.filter(read => read.table === 'buildings')
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', undefined)
  vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_ZONE_BUILDING_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_TERRITORY_REALTIME_ENABLED', 'true')
  localStorage.setItem('currentVisitor', 'tester')
  localStorage.setItem('auth_token', 'test')
  state.rows = [raw(), raw(2, 2)]
  state.rpc.mockResolvedValue({ data: true, error: null })
  state.summaries.mockImplementation(async (ids: number[]) => ids.map(id => ({ id, buildings: 1, units: 1, completed: 0, progress: 0, regularVisits: 0 })))
  state.changed.mockImplementation(async (ids: number[]) => ({ buildings: state.rows.filter(b => ids.includes(b.id)).map(toBuilding), histories: [] }))
})
afterEach(() => {
  cleanup(); vi.unstubAllEnvs(); vi.clearAllMocks(); localStorage.clear()
  state.reads = []; state.writes = []; state.buildingResponse = null; state.historyResponse = null; state.regionResponse = null; state.cardError = false
})

test.each((['admin', 'leader'] as const).flatMap(role => (['home', 'calendar'] as const).map(target => ({ role, target }))))('$role home defers progress but $target, territory and statistics restore required data', async ({ role, target }) => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  expect(buildingDemandForRoute(role, '/', '', false)).toBe('landing')
  expect(buildingDemandForRoute(role, '/settings', '', false)).toBe('landing')
  expect(buildingDemandForRoute(role, '/stats', '', true)).toBe('full')
  expect(buildingDemandForRoute(role, '/', '?openEvent=17', false)).toBe('calendar')
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, role, undefined, undefined, 'tester', mode), { initialProps: { mode: 'landing' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildingScopeReady).toBe(true)
  expect(buildingReads()).toEqual([])
  expect(result.current.cards).toEqual([])
  expect(state.reads.filter(read => (read.table === 'cards' && read.columns !== 'id') || read.table === 'territory_regions')).toEqual([])
  expect(state.reads.filter(read => read.table === 'visit_histories')).toEqual([])
  expect(state.summaries).not.toHaveBeenCalled()
  await act(async () => { await result.current.refetchAll(); await result.current.syncChangedBuildings([1]); await result.current.syncCreatedUnits([10]) })
  expect(state.summaries).not.toHaveBeenCalled()
  expect(buildingReads()).toEqual([])
  expect(state.reads.filter(read => read.table === 'visit_histories')).toEqual([])

  let release!: (rows: { id: number; units: number }[]) => void
  const sessionReads = state.reads.filter(read => read.table === 'service_sessions').length
  state.summaries.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  rerender({ mode: target })
  await waitFor(() => expect(state.summaries).toHaveBeenCalledOnce())
  expect(result.current.buildingScopeReady).toBe(false)
  await act(async () => release([{ id: 1, units: 73 }, { id: 2, units: 12 }]))
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.cards.map(card => card.units)).toEqual([73, 12])
  expect(state.reads.some(read => read.table === 'visit_histories')).toBe(true)
  expect(state.reads.filter(read => read.table === 'service_sessions')).toHaveLength(sessionReads)
  rerender({ mode: 'zone' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  rerender({ mode: 'full' })
  await waitFor(() => expect(result.current.fullBuildingReader?.ready).toBe(true))
  expect(result.current.buildings[0].memo).toBe('building private memo')
  const count = state.reads.length
  rerender({ mode: 'landing' })
  expect(result.current.buildingScopeReady).toBe(true)
  expect(result.current.buildings[0].memo).toBe('building private memo')
  expect(state.reads).toHaveLength(count)
})

test('home promotion failure stays gated until the full statistics retry succeeds', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', mode), { initialProps: { mode: 'landing' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.cardError = true
  rerender({ mode: 'full' })
  await waitFor(() => expect(result.current.buildingReadError).toBe(true))
  expect(result.current.buildingScopeReady).toBe(false)
  expect(result.current.fullBuildingReader?.ready).toBe(false)
  state.cardError = false
  await act(async () => { await result.current.retryBuildingRead() })
  expect(result.current.buildingScopeReady).toBe(true)
  expect(result.current.fullBuildingReader?.ready).toBe(true)
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
})

test.each(['false', undefined])('home deferral stays off without lightweight opt-in (%s)', flag => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', flag)
  expect(buildingDemandForRoute('admin', '/', '', false)).toBe('home')
  expect(buildingDemandForRoute('leader', '/home', '', true)).toBe('home')
  expect(buildingDemandForRoute('user', '/', '', false)).toBeUndefined()
  expect(buildingDemandForRoute('developer', '/', '', true)).toBeUndefined()
})

test.each(['admin', 'leader'] as const)('%s calendar preserves all team restaurant names and server progress without full details', async role => {
  const { result } = renderHook(() => useStore(true, role, undefined, undefined, 'tester', 'calendar'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(buildingReads()).toEqual([{ table: 'buildings', columns: CALENDAR_BUILDING_COLUMNS }])
  expect(CALENDAR_BUILDING_COLUMNS).toBe('id, card_id, name, address, units(id, building_id, number)')
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  expect(result.current.buildings[0].memo).toBeUndefined()
  expect(result.current.buildingDetailReader!.ready(1)).toBe(false)
  expect(result.current.territoryRealtime.checkpoint.baseline).toBeNull()
  const event = { id: 9, cardAssignments: [
    { userName: 'self', teamKey: 'a', assignedCardIds: [] },
    { userName: 'other', teamKey: 'b', assignedCardIds: [] },
  ] } as unknown as CalendarEvent
  const restaurants = [
    { eventId: 9, userName: 'self', buildingId: 1, unitId: 10 },
    { eventId: 9, userName: 'other', buildingId: 2, unitId: null },
    { eventId: 8, userName: 'other', buildingId: 1, unitId: 10 },
  ] as EventRestaurantAssignment[]
  const names = () => buildSharedAssignmentTeams(event, [], [], [], result.current.buildings, restaurants)
  expect(names().map(team => team.cardNames)).toEqual([['101'], ['Building 2']])
  state.rows[1].name = 'Renamed restaurant'
  await act(async () => { await result.current.syncChangedBuildings([2]) })
  expect(names()[1].cardNames).toEqual(['Renamed restaurant'])
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  act(() => result.current.applyPlaceDeletionSignal({ id: 99, targetType: 'building', buildingId: 2, unitId: null, unitIds: [20], returnVisitIds: [] }))
  expect(names()[1].cardNames).toEqual([])
})

test('home calendar zone home calendar reuse the richer status snapshot without another building read', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  for (const mode of ['calendar', 'zone', 'home', 'calendar', 'zone'] as BuildingDemand[]) {
    rerender({ mode })
    await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  }
  expect(buildingReads().map(read => read.columns)).toEqual([CALENDAR_BUILDING_COLUMNS, ZONE_BUILDING_COLUMNS])
  expect(result.current.buildings.map(b => b.name)).toEqual(['Building 1', 'Building 2'])
})

test.each(['admin', 'leader'] as const)('%s personal settings do not promote buildings; map and service still do', async role => {
  const paths = ['/settings', '/profile', '/privacy', '/notification-settings', '/location-permission-settings',
    '/settings/profile', '/settings/notification', '/settings/location-permission']
  for (const desktop of [false, true]) {
    for (const path of paths) expect(buildingDemandForRoute(role, path, '', desktop)).toBe('home')
    for (const path of ['/settings/meeting-notes', '/settings/users', '/settings/unknown']) {
      expect(buildingDemandForRoute(role, path, '', desktop)).toBe('full')
    }
    for (const search of ['?openEvent=9', '?openChat=9', '?unknown=1']) {
      expect(buildingDemandForRoute(role, '/settings', search, desktop)).toBe('full')
    }
  }
  const { result, rerender } = renderHook(({ path }) =>
    useStore(true, role, undefined, undefined, 'tester', buildingDemandForRoute(role, path, '', false)),
  { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const cards = result.current.cards
  state.reads = []
  for (const path of paths) await act(async () => { rerender({ path }) })
  expect(state.reads).toEqual([])
  expect(result.current.cards).toBe(cards)
  expect(result.current.fullBuildingReader!.ready).toBe(false)

  rerender({ path: '/map' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(buildingReads().map(read => read.columns)).toEqual([MAP_BUILDING_COLUMNS])
  const buildings = result.current.buildings
  state.reads = []
  await act(async () => { rerender({ path: '/settings' }) })
  expect(state.reads).toEqual([])
  expect(result.current.buildings).toBe(buildings)
  rerender({ path: '/territory' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  if (role === 'leader') {
    // 0170: a leader's mobile 나의 봉사 does not read full buildings until a tool asks for them.
    expect(result.current.fullBuildingReader!.ready).toBe(false)
    expect(buildingReads().map(read => read.columns)).not.toContain(expect.stringContaining('memo'))
    await act(async () => { result.current.fullBuildingReader!.request() })
  }
  await waitFor(() => expect(result.current.fullBuildingReader!.ready).toBe(true))
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
})

test.each([[false, 'true', 'landing'], [false, undefined, 'home'], [true, 'true', 'full'], [true, undefined, 'full']] as const)('leader mobile territory is light: desktop=%s lightweight=%s -> %s; admin and deep links stay full', (desktop, flag, mode) => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', flag)
  expect(buildingDemandForRoute('leader', '/territory', '', desktop)).toBe(mode)
  expect(buildingDemandForRoute('admin', '/territory', '', desktop)).toBe('full')
  expect(buildingDemandForRoute('developer', '/territory', '', desktop)).toBeUndefined()
  expect(buildingDemandForRoute('user', '/territory', '', desktop)).toBeUndefined()
  for (const search of ['?assignmentEvent=9', '?openEvent=9', '?unknown=1']) expect(buildingDemandForRoute('leader', '/territory', search, desktop)).toBe('full')
  for (const path of ['/territory/regular/7', '/territory/']) expect(buildingDemandForRoute('leader', path, '', desktop)).toBe('full')
})

test.each(['true', 'false', undefined])('opt-in management and assignment building reductions preserve gates with demo=%s', demo => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  const management = ['/users', '/settings/users', '/signup-requests', '/settings/signup-requests',
    '/settings/meeting-notes', '/special-periods', '/settings/special-periods', '/suggestions', '/settings/suggestions']
  for (const flag of ['true', 'false', undefined, 'TRUE', '1']) {
    vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', flag)
    for (const desktop of [false, true]) {
      for (const path of management) {
        expect(buildingDemandForRoute('admin', path, '', desktop)).toBe(flag === 'true' ? 'landing' : 'full')
      }
      expect(buildingDemandForRoute('admin', '/assignment', '', desktop))
        .toBe(flag === 'true' ? desktop ? 'home' : 'zone' : 'full')
      for (const path of [...management, '/assignment']) {
        expect(buildingDemandForRoute('leader', path, '', desktop)).toBe('full')
        for (const role of ['user', 'developer'] as const) {
          expect(buildingDemandForRoute(role, path, '', desktop)).toBeUndefined()
        }
        for (const search of ['?openEvent=9', '?openChat=9', '?unknown=1']) {
          expect(buildingDemandForRoute('admin', path, search, desktop)).toBe('full')
        }
        expect(buildingDemandForRoute('admin', path + '/edit', '', desktop)).toBe('full')
      }
      for (const path of ['/settings/unknown', '/settings/data-management', '/settings/territory-regions',
        '/regular-visits', '/settings/regular-visits', '/place-change-requests', '/settings/place-change-requests',
        '/service-logs', '/settings/service-logs', '/stats', '/territory']) {
        expect(buildingDemandForRoute('admin', path, '', desktop)).toBe('full')
      }
    }
  }
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_ZONE_BUILDING_DEMAND_ENABLED', 'false')
  expect(buildingDemandForRoute('admin', '/assignment', '', false)).toBe('full')
  expect(buildingDemandForRoute('admin', '/assignment', '', true)).toBe('home')
  vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', 'false')
  for (const path of [...management, '/assignment']) {
    for (const desktop of [false, true]) expect(buildingDemandForRoute('admin', path, '', desktop)).toBeUndefined()
  }
})

test.each([false, true])('opt-in assignment desktop=%s promotes from management without weakening map or editor completeness', async desktop => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  state.rows[1].units[0].usage_type = '상가'
  const { result, rerender } = renderHook(({ path }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', buildingDemandForRoute('admin', path, '', desktop)),
  { initialProps: { path: '/users' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(buildingReads()).toEqual([])
  expect(result.current.cards).toEqual([])
  rerender({ path: '/assignment' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  expect(buildingReads().map(read => read.columns)).toEqual(desktop ? [] : [ZONE_BUILDING_COLUMNS])
  expect(result.current.fullBuildingReader!.ready).toBe(false)
  if (!desktop) {
    expect(result.current.buildings.map(b => [buildingHasUsage(b, '주택'), buildingHasUsage(b, '상가')]))
      .toEqual([[true, false], [false, true]])
    expect(result.current.buildingDetailReader!.ready(1)).toBe(false)
    expect(result.current.buildings[0].units[0].memo).toBeUndefined()
  }
  rerender({ path: '/map' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.buildings[0].lat).toBe(37)
  if (!desktop) {
    expect(buildingReads().at(-1)?.columns).toBe(MAP_BUILDING_COLUMNS)
    expect(result.current.buildingDetailReader!.ready(1)).toBe(false)
    await act(async () => { await result.current.buildingDetailReader!.ensure(1) })
    expect(result.current.buildingDetailReader!.ready(1)).toBe(true)
  }
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  const buildings = result.current.buildings
  state.reads = []
  rerender({ path: '/settings/users' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.buildings).toBe(buildings)
  expect(state.reads).toEqual([])
  act(() => result.current.fullBuildingReader!.request())
  await waitFor(() => expect(result.current.fullBuildingReader!.ready).toBe(true))
  expect(result.current.buildings[1].units[0].memo).toBe('saved unit memo')
})

test.each(['admin', 'leader'] as const)('%s home detail adds only names and retains complete card summaries', async role => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, role, undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const cards = result.current.cards
  state.reads = []; state.summaries.mockClear()
  rerender({ mode: 'calendar' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(state.reads).toEqual([{ table: 'buildings', columns: CALENDAR_BUILDING_COLUMNS }])
  expect(state.summaries).not.toHaveBeenCalled()
  expect(result.current.cards).toBe(cards)
  expect(result.current.cards.map(c => c.units)).toEqual([1, 1])
  expect(result.current.fullBuildingReader!.ready).toBe(false)
  rerender({ mode: 'full' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(state.reads.some(read => read.table === 'visit_histories')).toBe(true)
  expect(state.reads.some(read => read.table === 'cards')).toBe(true)
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
})

test('service promotion overlaps card reads but waits for buildings before totals and histories', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'calendar' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const cards = result.current.cards
  const next = [raw(), raw(2, 2)]
  next[0].units.push({ ...raw().units[0], id: 11, number: '102' })
  let finish!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finish = resolve })
  state.reads = []
  rerender({ mode: 'full' })
  await waitFor(() => expect(state.reads.some(read => read.table === 'cards')).toBe(true))
  expect(result.current.buildingScopeReady).toBe(false)
  expect(result.current.cards).toBe(cards)
  expect(state.reads.some(read => read.table === 'visit_histories')).toBe(false)
  await act(async () => { finish({ data: next, error: null }) })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.cards.map(c => c.units)).toEqual([2, 1])
  expect(result.current.buildings[0]).toMatchObject({ lat: 37, lng: 127, memo: 'building private memo' })
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  expect(state.reads.some(read => read.table === 'visit_histories')).toBe(true)
})

test('card network read does not wait for region labels but publishes only after both complete', async () => {
  let finish!: (value: { data: unknown[]; error: null }) => void
  state.regionResponse = new Promise(resolve => { finish = resolve })
  const { result } = renderHook(() => useStore(true, 'leader', undefined, undefined, 'tester', 'home'))
  await waitFor(() => expect(state.reads.some(read => read.table === 'cards')).toBe(true))
  expect(result.current.loading).toBe(true)
  expect(result.current.cards).toEqual([])
  await act(async () => { finish({ data: [], error: null }) })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.cards).toHaveLength(2)
})

test('failed names-only navigation stays blocked and retries without erasing existing card totals', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const cards = result.current.cards
  state.buildingResponse = Promise.resolve({ data: [], error: new Error('offline') })
  rerender({ mode: 'calendar' })
  await waitFor(() => expect(result.current.buildingReadError).toBe(true))
  expect(result.current.buildingScopeReady).toBe(false)
  expect(result.current.cards).toBe(cards)
  await act(async () => { await result.current.retryBuildingRead() })
  expect(result.current.buildingReadError).toBe(false)
  expect(result.current.buildingScopeReady).toBe(true)
  expect(result.current.buildings).toHaveLength(2)
  expect(result.current.cards).toBe(cards)
})

test('failed initial home read cannot promote detail until a complete retry succeeds', async () => {
  state.cardError = true
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.error).toBeTruthy()
  expect(result.current.cards).toEqual([])
  state.reads = []
  await act(async () => { rerender({ mode: 'calendar' }) })
  expect(result.current.error).toBeTruthy()
  expect(result.current.buildingScopeReady).toBe(false)
  expect(state.reads).toEqual([])

  state.cardError = false
  await act(async () => { await result.current.refetchAll() })
  expect(result.current.error).toBeNull()
  expect(result.current.buildingScopeReady).toBe(true)
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  expect(buildingReads()).toEqual([{ table: 'buildings', columns: CALENDAR_BUILDING_COLUMNS }])
  expect(state.reads.some(read => read.table === 'cards')).toBe(true)
  expect(state.reads.some(read => read.table === 'service_sessions')).toBe(true)
})

test('calendar receives a new unit name and authoritative card totals after another device adds it', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'calendar'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.rows[0].units.push({ ...raw().units[0], id: 11, number: '102' })
  state.summaries.mockImplementation(async (ids: number[]) => ids.map(id => ({ id, buildings: 1, units: id === 1 ? 2 : 1, completed: 0, progress: 0, regularVisits: 0 })))
  await act(async () => { await result.current.syncCreatedUnits([11]) })
  expect(result.current.buildings[0].units.map(unit => unit.number)).toEqual(['101', '102'])
  expect(result.current.cards.find(card => card.id === 1)?.units).toBe(2)
})

test('zone list retains usage, forbidden, regular-visit and needs-visit counts but not coordinates/access histories/memos', () => {
  const samples = [raw(), raw(2), raw(3), raw(4)]
  samples[0].units[0].usage_type = '상가'; samples[0].units[0].is_restaurant = true
  samples[1].access_status = 'blocked'
  samples[2].units[0].regular_visits = [{ visitor_name: 'other', registered_at: '2026-01-01' }]
  samples[3].units[0].status = '만남'
  const shape = (b: ReturnType<typeof toBuilding>) => ({
    status: getBuildingStatus(b), house: buildingHasUsage(b, '주택'), shop: buildingHasUsage(b, '상가'),
    houseStatus: getBuildingStatus(scopeBuildingToUsage(b, '주택')),
    shopStatus: getBuildingStatus(scopeBuildingToUsage(b, '상가')),
    restaurant: b.units.filter(u => u.isRestaurant).length,
  })
  expect(samples.map(toZoneBuilding).map(shape)).toEqual(samples.map(toBuilding).map(shape))
  for (const field of ['card_id', 'type', 'warning', 'access_status', 'is_restaurant', 'units_surveyed', 'status', 'is_chinese', 'usage_type', 'regular_visits(visitor_name, registered_at)']) expect(ZONE_BUILDING_COLUMNS).toContain(field)
  for (const field of ['memo', 'lat', 'lng', 'building_access_events']) expect(ZONE_BUILDING_COLUMNS.split(/[, ()]+/)).not.toContain(field)
})

test.each(['calendar', 'zone'] as BuildingDemand[])('%s pagination reads all 1001 buildings', async mode => {
  state.rows = Array.from({ length: 1001 }, (_, i) => raw(i + 1))
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', mode))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildings).toHaveLength(1001)
  expect(buildingReads()).toHaveLength(2)
})

test('editor promotion waits for complete cards and buildings without unmounting its calendar; failure can retry', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'calendar'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.cardError = true
  act(() => result.current.fullBuildingReader!.request())
  await waitFor(() => expect(result.current.buildingReadError).toBe(true))
  expect(result.current.buildingScopeReady).toBe(true)
  expect(result.current.fullBuildingReader!.ready).toBe(false)
  state.cardError = false
  await act(async () => { await result.current.fullBuildingReader!.retry() })
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  const count = buildingReads().length
  act(() => result.current.fullBuildingReader!.request())
  expect(buildingReads()).toHaveLength(count)
})

test.each(['manual', 'foreground', 'realtime'] as const)('%s full refresh fallback retains readiness while pending, failed and recovered', async source => {
  const { result } = renderHook(() => useStore(true, 'leader', undefined, undefined, 'tester', 'calendar'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  act(() => result.current.fullBuildingReader!.request())
  await waitFor(() => expect(result.current.fullBuildingReader!.ready).toBe(true))
  const previous = result.current.buildings
  const refresh = () => {
    result.current.territoryRealtime.checkpoint.baseline = null
    return source === 'manual' ? result.current.refetchAll()
      : result.current.refetchSlices(['buildings', 'cards', 'visits'], { triggeredBy: source === 'foreground' ? 'foreground' : 'realtime:buildings' })
  }
  let finish!: (value: { data: RawBuilding[]; error: unknown }) => void
  state.buildingResponse = new Promise(resolve => { finish = resolve })
  let pending!: Promise<unknown>
  act(() => { pending = refresh().catch(error => error) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  expect(result.current.buildings).toBe(previous)
  await act(async () => { finish({ data: [], error: new Error('offline') }); await pending })
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  expect(result.current.buildings).toBe(previous)
  expect(result.current.error).toBeNull()
  state.rows = [raw(3)]
  await act(async () => { await refresh() })
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  expect(result.current.buildings.map(building => building.id)).toEqual([3])
})

test('late calendar names cannot replace a map snapshot or its coordinates', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', mode), { initialProps: { mode: 'calendar' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let finish!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finish = resolve })
  let old!: Promise<unknown>
  act(() => { old = result.current.refetchSlices(['buildings', 'cards']).catch(e => e) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  rerender({ mode: 'map' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  await act(async () => { finish({ data: [raw()], error: null }); await old })
  expect(result.current.buildings).toHaveLength(2)
  expect(result.current.buildings[0].lat).toBe(37)
})

test('full history response cannot resurrect a targeted cancel even with separate history-demand disabled', async () => {
  vi.stubEnv('VITE_PRIVILEGED_HISTORY_DEMAND_ENABLED', 'false')
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'zone'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.changed.mockResolvedValueOnce({ buildings: [toBuilding(raw())], histories: [{ id: 99, unitId: 10, visitor: 'tester', result: '만남', visitedAt: '2026-11-13' }] })
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  let finish!: (value: { data: unknown[]; error: null }) => void
  state.historyResponse = new Promise(resolve => { finish = resolve })
  let old!: Promise<unknown>
  act(() => { old = result.current.refetchSlices(['visitHistories']).catch(e => e) })
  await waitFor(() => expect(state.historyResponse).toBeNull())
  await act(async () => { await result.current.undoLatestVisit(1, 10) })
  await act(async () => { finish({ data: [{ id: 99, unit_id: 10, result: '만남', visited_at: '2026-11-13', created_at: '2026-11-13T00:00:00Z' }], error: null }); await old })
  expect(result.current.visitHistories).toEqual([])
  expect(state.rpc).toHaveBeenCalledWith('invalidate_visit_history_tx', expect.objectContaining({ p_history_id: 99 }))
})

test.each(['save', 'cancel'] as const)('%s recovery interrupted by a detail read retries only the read and waits for fresh data', async action => {
  const { result } = renderHook(() => useStore(true, 'leader', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  const savedHistory = { id: 99, unitId: 10, visitor: 'tester', result: '만남', visitedAt: '2026-11-13' }
  if (action === 'cancel') {
    state.rows[0].units[0].status = '만남'
    state.changed.mockResolvedValueOnce({ buildings: [toBuilding(state.rows[0])], histories: [savedHistory] })
    await act(async () => { await result.current.syncChangedBuildings([1]) })
  }
  state.writes = []; state.rpc.mockClear(); state.reads = []
  const stale = structuredClone(state.rows)
  state.rows[0].units[0].status = action === 'save' ? '부재' : '미방문'
  state.changed.mockRejectedValueOnce(new Error('targeted refresh offline'))
  let finishOld!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finishOld = resolve })
  let pending!: Promise<void>, completed = false
  act(() => {
    pending = (action === 'save' ? result.current.updateUnitStatus(1, 10, '부재') : result.current.undoLatestVisit(1, 10))
      .then(() => { completed = true })
  })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  // Opening the unit (or a realtime update) supersedes the full recovery read.
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  let finishFresh!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finishFresh = resolve })
  await act(async () => { finishOld({ data: stale, error: null }) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  expect(completed).toBe(false)
  expect(result.current.buildings[0].units[0].status).toBe(action === 'save' ? '부재' : '미방문')
  await act(async () => { finishFresh({ data: state.rows, error: null }); await pending })
  expect(completed).toBe(true)
  expect(buildingReads()).toHaveLength(2)
  expect(result.current.buildings[0].units[0].status).toBe(action === 'save' ? '부재' : '미방문')
  expect(result.current.visitHistories).toEqual([])
  if (action === 'save') expect(state.writes).toEqual(['units', 'visit_histories'])
  else expect(state.rpc.mock.calls.filter(([name]) => name === 'invalidate_visit_history_tx')).toHaveLength(1)
})

test('failed post-save full recovery rejects instead of reporting success', async () => {
  const { result } = renderHook(() => useStore(true, 'leader', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.writes = []; state.reads = []
  state.changed.mockRejectedValueOnce(new Error('targeted offline'))
  state.buildingResponse = Promise.resolve({ data: [], error: new Error('full offline') })
  await act(async () => { await expect(result.current.updateUnitStatus(1, 10, '부재')).rejects.toThrow('Building data load failed') })
  expect(buildingReads()).toHaveLength(1)
  expect(state.writes).toEqual(['units', 'visit_histories'])
})

test.each(['unmount', 'disable'] as const)('post-save recovery never starts another read after store %s', async lifecycle => {
  const { result, unmount, rerender } = renderHook(({ enabled }) =>
    useStore(enabled, 'leader', undefined, undefined, 'tester', 'map'), { initialProps: { enabled: true } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.reads = []; state.writes = []
  state.changed.mockRejectedValueOnce(new Error('targeted offline'))
  let finish!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finish = resolve })
  let pending!: Promise<unknown>
  act(() => { pending = result.current.updateUnitStatus(1, 10, '부재').catch(error => error) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  if (lifecycle === 'unmount') unmount()
  else rerender({ enabled: false })
  await act(async () => { finish({ data: state.rows, error: null }); await pending })
  expect(await pending).toMatchObject({ name: 'SupersededReadError', message: 'Visit recovery disposed' })
  expect(buildingReads()).toHaveLength(1)
  expect(state.writes).toEqual(['units', 'visit_histories'])
})

test('post-cancel recovery retries when history, not buildings, is superseded and never resurrects the cancelled visit', async () => {
  const { result } = renderHook(() => useStore(true, 'leader', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.rows[0].units[0].status = '만남'
  state.changed.mockResolvedValueOnce({ buildings: [toBuilding(state.rows[0])], histories: [
    { id: 99, unitId: 10, visitor: 'tester', result: '만남', visitedAt: '2026-11-13' },
  ] })
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  state.rpc.mockClear(); state.reads = []
  state.rows[0].units[0].status = '미방문'
  state.changed.mockRejectedValueOnce(new Error('targeted offline'))
  let finishBuildings!: (value: { data: RawBuilding[]; error: null }) => void
  state.buildingResponse = new Promise(resolve => { finishBuildings = resolve })
  let pending!: Promise<void>, completed = false
  act(() => { pending = result.current.undoLatestVisit(1, 10).then(() => { completed = true }) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  let finishHistory!: (value: { data: unknown[]; error: null }) => void
  state.historyResponse = new Promise(resolve => { finishHistory = resolve })
  await act(async () => { finishBuildings({ data: state.rows, error: null }) })
  await waitFor(() => expect(state.historyResponse).toBeNull())
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  state.buildingResponse = new Promise(resolve => { finishBuildings = resolve })
  await act(async () => { finishHistory({ data: [
    { id: 99, unit_id: 10, result: '만남', visited_at: '2026-11-13', created_at: '2026-11-13T00:00:00Z' },
  ], error: null }) })
  await waitFor(() => expect(state.buildingResponse).toBeNull())
  expect(completed).toBe(false)
  expect(result.current.visitHistories).toEqual([])
  await act(async () => { finishBuildings({ data: state.rows, error: null }); await pending })
  expect(completed).toBe(true)
  expect(result.current.visitHistories).toEqual([])
  expect(buildingReads()).toHaveLength(2)
  expect(state.rpc.mock.calls.filter(([name]) => name === 'invalidate_visit_history_tx')).toHaveLength(1)
})

test.each(['calendar', 'zone'] as BuildingDemand[])('store itself restores full %s reads when the new flag is explicitly false', async mode => {
  vi.stubEnv('VITE_DEMO_MODE', 'true'); vi.stubEnv('VITE_CALENDAR_ZONE_BUILDING_DEMAND_ENABLED', 'false')
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', mode))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  expect(result.current.fullBuildingReader?.ready).toBe(true)
})

test.each([['false', undefined, false], ['true', undefined, true], ['false', 'true', true], ['true', 'false', false]] as const)(
  'calendar/zone opt-in demo=%s flag=%s', (demo, flag, enabled) => {
    vi.stubEnv('VITE_DEMO_MODE', demo); vi.stubEnv('VITE_CALENDAR_ZONE_BUILDING_DEMAND_ENABLED', flag)
    for (const role of ['admin', 'leader'] as const) {
      for (const desktop of [false, true]) expect(buildingDemandForRoute(role, '/calendar', '?openEvent=9', desktop)).toBe(enabled ? 'calendar' : 'full')
      for (const path of ['/', '/home']) {
        expect(buildingDemandForRoute(role, path, '?openEvent=9', false)).toBe(enabled ? 'calendar' : 'full')
        expect(buildingDemandForRoute(role, path, '?openEvent=9', true)).toBe('full')
        for (const search of ['?openEvent=bad', '?openEvent=0', '?openChat=9']) {
          expect(buildingDemandForRoute(role, path, search, false)).toBe('full')
        }
      }
      expect(buildingDemandForRoute(role, '/zone', '?level=cards&region=R&dong=D&scope=mine', false)).toBe(enabled ? 'zone' : 'full')
      expect(buildingDemandForRoute(role, '/zone', '?tab=informal', false)).toBe(enabled ? 'zone' : 'full')
      expect(buildingDemandForRoute(role, '/zone', '?scope=mine&groupCode=dongtan', false)).toBe(enabled ? 'zone' : 'full')
      for (const search of ['?groupCode=a&groupCode=b', '?scope=mine&scope=all', '?groupCode=a&openEvent=7', '?tab=restaurant', '?view=map', '?unknown=1']) expect(buildingDemandForRoute(role, '/zone', search, false)).toBe('full')
      expect(buildingDemandForRoute(role, '/zone', '', true)).toBe('full')
    }
    for (const role of ['user', 'developer'] as const) expect(buildingDemandForRoute(role, '/calendar', '', false)).toBeUndefined()
    vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', 'false')
    expect(buildingDemandForRoute('admin', '/calendar', '', false)).toBeUndefined()
  },
)

test.each(['admin', 'leader'] as const)('%s home uses complete card summaries without a building payload or recovery baseline', async role => {
  const { result } = renderHook(() => useStore(true, role, undefined, undefined, 'tester', 'home'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.error).toBeNull()
  expect(result.current.buildings).toEqual([])
  expect(buildingReads()).toHaveLength(0)
  expect(result.current.cards.map(card => card.units)).toEqual([1, 1])
  expect(result.current.territoryRealtime.checkpoint.baseline).toBeNull()
  await act(async () => { await result.current.refetchSlices(['buildings', 'cards', 'visits'], { triggeredBy: 'foreground' }) })
  expect(buildingReads()).toHaveLength(0)
  expect(result.current.territoryRealtime.checkpoint.baseline).toBeNull()
})

test('home -> map -> unit detail -> home -> map preserves pins and memo cache without extra payload reads', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ mode: 'map' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(buildingReads()).toEqual([{ table: 'buildings', columns: MAP_BUILDING_COLUMNS }])
  expect(result.current.buildings[0].units[0].status).toBe('미방문')
  expect(result.current.buildings[0].units[0].memo).toBeUndefined()
  expect(result.current.buildingDetailReader?.ready(1)).toBe(false)
  await act(async () => { await result.current.buildingDetailReader!.ensure(1) })
  expect(state.changed).toHaveBeenCalledExactlyOnceWith([1])
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  await act(async () => { await result.current.buildingDetailReader!.ensure(1) })
  rerender({ mode: 'home' }); rerender({ mode: 'map' })
  expect(result.current.buildingScopeReady).toBe(true)
  expect(buildingReads()).toHaveLength(1)
  expect(state.changed).toHaveBeenCalledTimes(1)
})

test('full consumers promote once and preserve complete memos on later home/map visits', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ mode: 'full' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
  expect(result.current.buildingDetailReader!.ready(2)).toBe(true)
  rerender({ mode: 'home' }); rerender({ mode: 'full' })
  expect(buildingReads()).toHaveLength(1)
})

test('failed demand blocks the new screen and explicit retry opens it', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.buildingResponse = Promise.resolve({ data: [], error: new Error('offline') })
  rerender({ mode: 'map' })
  await waitFor(() => expect(result.current.buildingReadError).toBe(true))
  expect(result.current.buildingScopeReady).toBe(false)
  await act(async () => { await result.current.retryBuildingRead() })
  expect(result.current.buildingScopeReady).toBe(true)
})

test('a failed card read cannot mark a new full building screen ready', async () => {
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'admin', undefined, undefined, 'tester', mode), { initialProps: { mode: 'home' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.cardError = true
  rerender({ mode: 'full' })
  await waitFor(() => expect(result.current.buildingReadError).toBe(true))
  expect(result.current.buildingScopeReady).toBe(false)
})

test('map reads every page before becoming ready', async () => {
  state.rows = Array.from({ length: 1001 }, (_, index) => raw(index + 1))
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildings).toHaveLength(1001)
  expect(buildingReads()).toHaveLength(2)
})

test('save and cancel after a thin map use authoritative targeted refresh and preserve other buildings', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  const visit = { id: 10, unitId: 10, visitor: 'tester', result: '만남' as const, timeSlot: '오전' as const, visitedAt: '2026-11-13' }
  const saved = raw(); saved.units[0].status = '만남'
  state.changed.mockResolvedValueOnce({ buildings: [toBuilding(saved)], histories: [visit] })
  await act(async () => { await result.current.updateUnitStatus(1, 10, '만남') })
  expect(result.current.cards[0].progress).toBe(100)
  expect(result.current.visitHistories).toEqual([visit])
  state.changed.mockResolvedValueOnce({ buildings: [toBuilding(raw())], histories: [] })
  await act(async () => { await result.current.undoLatestVisit(1, 10) })
  expect(result.current.visitHistories).toEqual([])
  expect(result.current.buildings[0].units[0].status).toBe('미방문')
  expect(result.current.buildings[1].id).toBe(2)
  expect(result.current.cards[0].progress).toBe(0)
  expect(buildingReads()).toHaveLength(1)
})

test('a slow old detail cannot resurrect a cancelled record or deleted unit', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  let finish!: (value: unknown) => void
  state.changed.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  let old!: Promise<unknown>
  act(() => { old = result.current.buildingDetailReader!.ensure(1).catch(error => error) })
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  await act(async () => { finish({ buildings: [toBuilding({ ...raw(), units: [{ ...raw().units[0], status: '만남', memo: 'old' }] })], histories: [] }); await old })
  expect(result.current.buildings[0].units[0].status).toBe('미방문')
  expect(result.current.buildings[0].units[0].memo).toBe('saved unit memo')
})

test('production full history read cannot resurrect a record after a targeted cancel', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  let finish!: (value: { data: unknown[]; error: unknown }) => void
  state.historyResponse = new Promise(resolve => { finish = resolve })
  let read!: Promise<unknown>
  act(() => { read = result.current.refetchSlices(['visitHistories']).catch(error => error) })
  await waitFor(() => expect(state.historyResponse).toBeNull())
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  await act(async () => {
    finish({ data: [{ id: 99, unit_id: 10, result: '부재', visited_at: '2026-11-13', created_at: '2026-11-13T00:00:00Z' }], error: null })
    expect(await read).toEqual(expect.objectContaining({ name: 'SupersededReadError' }))
  })
  expect(result.current.visitHistories).toEqual([])
})

test('building move recomputes both cards after a map summary', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.rows[0].card_id = 2
  await act(async () => { await result.current.syncChangedBuildings([1]) })
  expect(result.current.cards.map(card => card.buildings)).toEqual([0, 2])
})

test('a new account/store cannot reuse another account memo details', async () => {
  const first = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(first.result.current.loading).toBe(false))
  await act(async () => { await first.result.current.buildingDetailReader!.ensure(1) })
  first.unmount()
  const second = renderHook(() => useStore(true, 'admin', undefined, undefined, 'other', 'map'))
  await waitFor(() => expect(second.result.current.loading).toBe(false))
  expect(second.result.current.buildingDetailReader!.ready(1)).toBe(false)
  expect(second.result.current.buildings[0].units[0].memo).toBeUndefined()
})

test('a late detail from a disposed store cannot mark its cache complete', async () => {
  const { result, unmount } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  let finish!: (value: unknown) => void
  state.changed.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  let old!: Promise<unknown>
  act(() => { old = result.current.buildingDetailReader!.ensure(1).catch(error => error) })
  unmount()
  finish({ buildings: [toBuilding(raw())], histories: [] })
  expect(await old).toEqual(expect.objectContaining({ name: 'SupersededReadError' }))
})

test('explicit false restores eager full reads even in demo', async () => {
  vi.stubEnv('VITE_DEMO_MODE', 'true'); vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', 'false')
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'home'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildings[0].memo).toBe('building private memo')
  expect(result.current.buildingDetailReader).toBeNull()
})

test('home deletion refreshes summaries without replacing their counts with an empty snapshot', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'home'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.summaries.mockResolvedValueOnce([{ id: 1, units: 0 }, { id: 2, units: 1 }])
  await act(async () => { result.current.applyPlaceDeletionSignal({ id: 9, targetType: 'building', buildingId: 1, unitId: null, unitIds: [10], returnVisitIds: [] }) })
  expect(result.current.cards.map(card => card.units)).toEqual([0, 1])
  expect(buildingReads()).toHaveLength(0)
})

test('a deleted building loses its complete-detail cache', async () => {
  const { result } = renderHook(() => useStore(true, 'admin', undefined, undefined, 'tester', 'map'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  await act(async () => { await result.current.buildingDetailReader!.ensure(1) })
  expect(result.current.buildingDetailReader!.ready(1)).toBe(true)
  act(() => result.current.applyPlaceDeletionSignal({ id: 9, targetType: 'building', buildingId: 1, unitId: null, unitIds: [10], returnVisitIds: [] }))
  expect(result.current.buildingDetailReader!.ready(1)).toBe(false)
  await expect(result.current.buildingDetailReader!.ensure(1)).rejects.toThrow('Building unavailable')
})

test.each(['user', 'developer'] as const)('%s ignores a home demand', async role => {
  const { result } = renderHook(() => useStore(true, role, undefined, undefined, 'tester', 'home'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.buildings[0].memo).toBe('building private memo')
  expect(result.current.buildingDetailReader).toBeNull()
})

test.each([
  ['false', undefined, false], ['true', undefined, true], ['false', 'true', true], ['true', 'false', false],
])('flag demo=%s override=%s', (demo, flag, enabled) => {
  vi.stubEnv('VITE_DEMO_MODE', demo); vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', flag)
  expect(buildingDemandForRoute('admin', '/', '', false)).toBe(enabled ? 'home' : undefined)
  expect(buildingDemandForRoute('leader', '/map', '', false)).toBe(enabled ? 'map' : undefined)
  expect(buildingDemandForRoute('admin', '/map', '', true)).toBe(enabled ? 'full' : undefined)
  expect(buildingDemandForRoute('admin', '/', '?homeEvent=1', false)).toBe(enabled ? 'full' : undefined)
  expect(buildingDemandForRoute('admin', '/stats', '', false)).toBe(enabled ? 'full' : undefined)
  expect(buildingDemandForRoute('user', '/', '', false)).toBeUndefined()
})

test('detail editor never mounts a blank memo while its read is pending, supports retry and then cache', async () => {
  const ensure = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
  let ready = false
  const reader = { ready: () => ready, ensure }
  const view = () => <BuildingDetailContext.Provider value={reader}><BuildingDetailGate buildingId={1}><input aria-label="memo editor" defaultValue="saved" /></BuildingDetailGate></BuildingDetailContext.Provider>
  const { rerender } = render(view())
  expect(screen.queryByRole('textbox')).toBeNull()
  await screen.findByRole('alert')
  act(() => { screen.getByRole('button').click() })
  await waitFor(() => expect(ensure).toHaveBeenCalledTimes(2))
  ready = true; rerender(view())
  expect(screen.getByRole('textbox').getAttribute('value')).toBe('saved')
})

// 0170 Codex review: 나의 봉사 labels learn which store buildings are real places and when to refresh.
test.each([['calendar', false], ['zone', false], ['map', true], ['full', true]] as const)('leader %s -> light 나의 봉사: store places usable=%s', async (tier, usable) => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'landing' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.serviceLabelSource.storePlaces).toBe(false)
  rerender({ mode: tier })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  rerender({ mode: buildingDemandForRoute('leader', '/territory', '', false)! })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  expect(result.current.serviceLabelSource.storePlaces).toBe(usable)
  if (tier === 'calendar' || tier === 'zone') expect(result.current.buildings[0]).toMatchObject({ lat: 0, lng: 0 })
})

test('label revision moves after later successful territory refreshes only', async () => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  const { result, rerender } = renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'landing' as BuildingDemand } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const first = result.current.serviceLabelSource
  expect(first.revision).toBe(0)
  await act(async () => { await result.current.refetchAll() })
  expect(result.current.serviceLabelSource.revision).toBe(1)
  await act(async () => { await result.current.refetchSlices(['calendar']) })
  expect(result.current.serviceLabelSource.revision).toBe(1)
  // A map tier really reads cards; its failure must not claim fresher labels.
  rerender({ mode: 'map' })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  const afterMap = result.current.serviceLabelSource.revision
  state.cardError = true
  await act(async () => { await result.current.refetchSlices(['cards']).catch(() => {}) })
  expect(result.current.serviceLabelSource.revision).toBe(afterMap)
  state.cardError = false
  await act(async () => { await result.current.refetchSlices(['buildings', 'cards'], { triggeredBy: 'realtime:unit-created-recovery' }) })
  expect(result.current.serviceLabelSource.revision).toBe(afterMap + 1)
})

// 0171: the restaurant sheet asks for the map snapshot only; an existing one is reused.
const lightLeader = () => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', 'true')
  return renderHook(({ mode }: { mode: BuildingDemand }) =>
    useStore(true, 'leader', undefined, undefined, 'tester', mode), { initialProps: { mode: 'landing' as BuildingDemand } })
}
test('a map request from light 나의 봉사 reads map columns, not full, and full stays a separate request', async () => {
  const { result } = lightLeader()
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(buildingReads()).toEqual([])
  expect(result.current.fullBuildingReader).toMatchObject({ mapReady: false, ready: false })
  act(() => result.current.fullBuildingReader!.requestMap())
  await waitFor(() => expect(result.current.fullBuildingReader!.mapReady).toBe(true))
  expect(buildingReads().map(read => read.columns)).toEqual([MAP_BUILDING_COLUMNS])
  expect(result.current.fullBuildingReader!.ready).toBe(false)
  expect(result.current.buildings.find(b => b.id === 1)).toMatchObject({ lat: 37, lng: 127, name: 'Building 1' })
  expect(result.current.buildings.find(b => b.id === 1)?.memo).toBeFalsy()
  // Repeating the map request reads nothing more.
  act(() => result.current.fullBuildingReader!.requestMap())
  await act(async () => {})
  expect(buildingReads()).toHaveLength(1)
  act(() => result.current.fullBuildingReader!.request())
  await waitFor(() => expect(result.current.fullBuildingReader!.ready).toBe(true))
  expect(buildingReads()).toHaveLength(2)
  expect(buildingReads()[1].columns).not.toBe(MAP_BUILDING_COLUMNS)
  expect(buildingReads()[1].columns).toContain('memo')
  // A later map request never downgrades a full snapshot.
  act(() => result.current.fullBuildingReader!.requestMap())
  await act(async () => {})
  expect(buildingReads()).toHaveLength(2)
  expect(result.current.fullBuildingReader!.ready).toBe(true)
  // ...not even on the next refresh, which must read full again.
  await act(async () => { await result.current.refetchAll() })
  expect(buildingReads().at(-1)!.columns).toContain('memo')
  expect(result.current.fullBuildingReader!.ready).toBe(true)
})

test.each(['map', 'full'] as const)('assignment %s then light 나의 봉사: the restaurant sheet reuses it with no building read', async tier => {
  const { result, rerender } = lightLeader()
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ mode: tier })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  rerender({ mode: 'landing' })
  const before = buildingReads().length
  expect(result.current.fullBuildingReader!.mapReady).toBe(true)
  act(() => result.current.fullBuildingReader!.requestMap())
  await act(async () => {})
  expect(buildingReads()).toHaveLength(before)
})

test.each(['calendar', 'zone'] as const)('%s snapshots are not map data: the sheet still reads the map snapshot', async tier => {
  const { result, rerender } = lightLeader()
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ mode: tier })
  await waitFor(() => expect(result.current.buildingScopeReady).toBe(true))
  rerender({ mode: 'landing' })
  expect(result.current.fullBuildingReader!.mapReady).toBe(false)
  act(() => result.current.fullBuildingReader!.requestMap())
  await waitFor(() => expect(result.current.fullBuildingReader!.mapReady).toBe(true))
  expect(buildingReads().at(-1)!.columns).toBe(MAP_BUILDING_COLUMNS)
})

test('a failed map request stays gated and retries into the map snapshot', async () => {
  const { result } = lightLeader()
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.buildingResponse = Promise.resolve({ data: [], error: new Error('offline') })
  act(() => result.current.fullBuildingReader!.requestMap())
  await waitFor(() => expect(result.current.fullBuildingReader!.error).toBe(true))
  expect(result.current.fullBuildingReader!.mapReady).toBe(false)
  await act(async () => { await result.current.fullBuildingReader!.retry() })
  expect(result.current.fullBuildingReader!.mapReady).toBe(true)
  expect(result.current.fullBuildingReader!.error).toBe(false)
  expect(buildingReads().at(-1)!.columns).toBe(MAP_BUILDING_COLUMNS)
})

// Codex 0171 review: a map request that arrives while a full request is still pending must not lower it.
test.each(['same act', 'while the full read is pending'] as const)('full then map (%s) keeps and completes the full snapshot', async timing => {
  const { result } = lightLeader()
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.buildingResponse = new Promise(resolve => { release = () => resolve({ data: structuredClone(state.rows), error: null }) })
  if (timing === 'same act') act(() => { result.current.fullBuildingReader!.request(); result.current.fullBuildingReader!.requestMap() })
  else {
    act(() => result.current.fullBuildingReader!.request())
    await waitFor(() => expect(buildingReads()).toHaveLength(1))
    act(() => result.current.fullBuildingReader!.requestMap())
  }
  await act(async () => { release() })
  await waitFor(() => expect(result.current.fullBuildingReader!.ready).toBe(true))
  expect(buildingReads().every(read => read.columns.includes('memo'))).toBe(true)
  expect(result.current.fullBuildingReader!.mapReady).toBe(true)
})

// 0172: an administrator viewing the leader/volunteer mobile screen gets the light 나의 봉사.
test.each([[false, 'true', 'landing'], [false, undefined, 'home'], [true, 'true', 'full'], [true, undefined, 'full']] as const)('admin viewing leader/user: desktop=%s lightweight=%s -> %s; own view and deep links stay full', (desktop, flag, mode) => {
  vi.stubEnv('VITE_ROUTE_LIGHTWEIGHT_ENABLED', flag)
  for (const view of ['leader', 'user'] as const) {
    expect(buildingDemandForRoute('admin', '/territory', '', desktop, view)).toBe(mode)
    for (const search of ['?assignmentEvent=9', '?openEvent=9']) expect(buildingDemandForRoute('admin', '/territory', search, desktop, view)).toBe('full')
    expect(buildingDemandForRoute('admin', '/territory/regular/7', '', desktop, view)).toBe('full')
  }
  expect(buildingDemandForRoute('admin', '/territory', '', desktop, 'admin')).toBe('full')
  expect(buildingDemandForRoute('admin', '/territory', '', desktop)).toBe('full')
  // A volunteer view never widens what a leader account gets, and developer stays outside demand.
  expect(buildingDemandForRoute('leader', '/territory', '', desktop, 'admin')).toBe(mode)
  expect(buildingDemandForRoute('developer', '/territory', '', desktop, 'leader')).toBeUndefined()
  // Other admin routes ignore the view.
  expect(buildingDemandForRoute('admin', '/map', '', desktop, 'leader')).toBe(desktop ? 'full' : 'map')
})
