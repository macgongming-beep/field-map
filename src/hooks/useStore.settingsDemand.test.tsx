import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStore } from './useStore'
import type { Role } from '../types'

const state = vi.hoisted(() => ({
  reads: [] as string[], events: [] as Record<string, unknown>[], assignments: [] as Record<string, unknown>[],
  hold: null as Promise<void> | null, fail: '', discover: vi.fn(),
  settingsReplies: [] as Promise<{ data: { key: string; value: string }[]; error: null | Error }>[],
  holds: {} as Record<string, Promise<void>>, rows: {} as Record<string, unknown[]>,
}))
vi.mock('../lib/recipientStore', async original => ({
  ...await original<typeof import('../lib/recipientStore')>(),
  createRecipientStoreReader: () => ({
    resume() {}, dispose() {}, refresh() {}, scoped: true,
    discover: state.discover, setDetailTarget() {},
    cardIds: () => [], validateCards() {}, allowsCard: () => false,
    read: async () => ({ buildings: [], boundaries: [] }),
  }),
}))
vi.mock('../lib/supabase', () => ({ supabase: {
  rpc: async (name: string) => { state.reads.push(name); return { data: [], error: null } },
  from: (table: string) => {
    let lookup = false
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'order', 'range', 'eq', 'in', 'is', 'gte', 'gt', 'lte', 'neq']) chain[method] = () => chain
    chain.limit = () => { lookup = true; return chain }
    chain.then = async (resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
      state.reads.push(table)
      if (table === 'app_settings' && state.settingsReplies.length) return state.settingsReplies.shift()!.then(resolve, reject)
      const data = table === 'calendar_events' ? [...state.events]
        : table === 'event_card_assignments' ? [...state.assignments] : lookup ? [{ id: 1 }] : state.rows[table] ?? []
      const hold = state.holds[table] ?? (table === 'calendar_events' ? state.hold : null)
      await hold
      return Promise.resolve({ data, error: table === state.fail ? new Error('offline') : null }).then(resolve, reject)
    }
    return chain
  },
} }))

const event = (id: number, names: string[]) => ({
  id, event_date: '2026-11-30', time: '10:00', title: 'test', type: '주택',
  event_participants: names.map((user_name, index) => ({ id: id * 10 + index, user_name, role: 'user' })),
})
function useRouteStore(path: string, role: Role = 'user', enabled = true) {
  return useStore(enabled, role, role === 'user' ? 'Volunteer' : undefined, 'full', 'Volunteer',
    undefined, undefined, { scope: 'none', entry: path }, { pathname: path, search: '', desktop: false })
}
beforeEach(() => {
  vi.stubEnv('VITE_CALENDAR_INITIAL_RECOVERY_ENABLED', 'true')
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'false')
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_RECIPIENT_BUILDING_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_RECIPIENT_CARD_SCOPE_ENABLED', 'true')
  vi.stubEnv('VITE_SCOPED_VISIT_HISTORY_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
  state.reads = []; state.events = [event(1, ['Volunteer', 'Other team'])]; state.assignments = []
  state.hold = null; state.fail = ''; state.discover.mockReset().mockResolvedValue(undefined)
  state.settingsReplies = []
  state.holds = {}; state.rows = {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

const resourceCases = (['user', 'admin'] as const).flatMap(role =>
  (['event_restaurant_assignments', 'event_informal_assignments'] as const).flatMap(table =>
    [false, true].map(cancel => ({ role, table, cancel }))))
function assignmentRows(table: string) {
  const target = table === 'event_restaurant_assignments' ? 'building_id' : 'asset_id'
  return { target, a: { id: 1, event_id: 1, user_name: 'Volunteer', [target]: 10 },
    b: { id: 2, event_id: 1, user_name: 'Other team', [target]: 20 } }
}
function shownAssignments(store: ReturnType<typeof useStore>, table: string) {
  return table === 'event_restaurant_assignments'
    ? store.eventRestaurantAssignments.map(row => [row.userName, row.buildingId])
    : store.eventInformalAssignments.map(row => [row.userName, row.assetId])
}

test.each(resourceCases)('connection recovery reconciles $table, $role, cancel=$cancel without unrelated resources', async ({ role, table, cancel }) => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  const { a, b, target } = assignmentRows(table)
  state.rows[table] = [a, b]
  const { result } = renderHook(() => useRouteStore('/territory', role))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.rows[table] = cancel ? [b] : [{ ...a, [target]: 30 }, b]
  state.events = [event(1, cancel ? ['Other team'] : ['Volunteer', 'Other team'])]
  state.reads = []
  await act(async () => result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }))
  expect(shownAssignments(result.current, table)).toEqual(cancel ? [['Other team', 20]] : [['Volunteer', 30], ['Other team', 20]])
  expect(state.reads.filter(t => t === 'event_informal_assignments')).toHaveLength(1)
  expect(state.reads.filter(t => t === 'event_restaurant_assignments')).toHaveLength(1)
  expect(state.reads).not.toContain('informal_assets')
  expect(state.reads).not.toContain('informal_groups')
})

test.each(resourceCases)('slow pre-connection $table cannot satisfy catch-up, $role, cancel=$cancel', async ({ role, table, cancel }) => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  const { a, b, target } = assignmentRows(table)
  state.rows[table] = [a, b]
  let release!: () => void
  state.holds[table] = new Promise(resolve => { release = resolve })
  const { result } = renderHook(() => useRouteStore('/territory', role))
  await waitFor(() => expect(state.reads).toContain(table))
  state.rows[table] = cancel ? [b] : [{ ...a, [target]: 30 }, b]
  delete state.holds[table]
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  await act(async () => {})
  expect(state.reads.filter(t => t === table)).toHaveLength(1)
  await act(async () => { release(); await recovery })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(shownAssignments(result.current, table)).toEqual(cancel ? [['Other team', 20]] : [['Volunteer', 30], ['Other team', 20]])
  expect(state.reads.filter(t => t === table)).toHaveLength(2)
  expect(state.reads.filter(t => t === 'informal_assets')).toHaveLength(1)
})

test.each(['event_restaurant_assignments', 'event_informal_assignments'])('failed %s recovery preserves both lists, retry applies cancellation', async table => {
  for (const name of ['event_restaurant_assignments', 'event_informal_assignments']) {
    const { a, b } = assignmentRows(name); state.rows[name] = [a, b]
  }
  const { result } = renderHook(() => useRouteStore('/territory', 'admin'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  for (const name of ['event_restaurant_assignments', 'event_informal_assignments']) state.rows[name] = state.rows[name].slice(1)
  state.fail = table
  await act(async () => {
    await expect(result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' })).rejects.toThrow('Assignment data load failed')
  })
  for (const name of ['event_restaurant_assignments', 'event_informal_assignments']) expect(shownAssignments(result.current, name)).toEqual([['Volunteer', 10], ['Other team', 20]])
  state.fail = ''
  await act(async () => result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }))
  for (const name of ['event_restaurant_assignments', 'event_informal_assignments']) expect(shownAssignments(result.current, name)).toEqual([['Other team', 20]])
})

test.each(['true', 'false'])('late assignment catch-up cannot resurrect cancellation after newer resources (shared guard %s)', async guard => {
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', guard)
  const table = 'event_restaurant_assignments'
  const { a, b } = assignmentRows(table); state.rows[table] = [a, b]
  const { result } = renderHook(() => useRouteStore('/territory', 'admin'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.reads = []
  let release!: () => void
  state.holds[table] = new Promise(resolve => { release = resolve })
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  const settled = recovery.catch(error => error)
  await waitFor(() => expect(state.reads).toContain(table))
  state.rows[table] = [b]; delete state.holds[table]
  await act(async () => result.current.refetchSlices(['resources'], { triggeredBy: 'mutation:resources' }))
  await act(async () => release())
  expect((await settled).name).toBe('SupersededReadError')
  expect(shownAssignments(result.current, table)).toEqual([['Other team', 20]])
})

test.each(['settings', 'logout'])('assignment recovery waiting for old resources stops on %s', async destination => {
  const { result, rerender } = renderHook(({ path, enabled }) => useRouteStore(path, 'admin', enabled), {
    initialProps: { path: '/territory', enabled: true },
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.holds.event_restaurant_assignments = new Promise(resolve => { release = resolve })
  let old!: Promise<void>
  act(() => { old = result.current.refetchSlices(['resources'], { triggeredBy: 'foreground' }) })
  const oldSettled = old.catch(error => error)
  await waitFor(() => expect(state.reads.filter(t => t === 'event_restaurant_assignments')).toHaveLength(2))
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  const settled = recovery.catch(error => error)
  await act(async () => {})
  rerender({ path: destination === 'settings' ? '/settings' : '/territory', enabled: destination !== 'logout' })
  const reads = [...state.reads]
  await act(async () => { release(); await oldSettled; await settled })
  expect(state.reads).toEqual(reads)
})

test('an abandoned calendar startup cannot retry and supersede the new service read', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', 'true')
  let releaseCalendar!: () => void
  state.hold = new Promise(resolve => { releaseCalendar = resolve })
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/calendar' } })
  await waitFor(() => expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(1))
  let releaseService!: () => void
  state.hold = new Promise(resolve => { releaseService = resolve })
  rerender({ path: '/territory' })
  await waitFor(() => expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(2))
  state.hold = new Promise(() => {})
  await act(async () => releaseCalendar())
  await act(async () => releaseService())
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(2)
  expect(result.current.error).toBeNull()
})

test.each([{ enabled: true, guards: false }, { enabled: false, guards: false }, { enabled: true, guards: true }])('late full calendar cannot resurrect cancellation (%j)', async ({ enabled, guards }) => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', String(enabled))
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', String(guards))
  vi.stubEnv('VITE_CALENDAR_EVENT_REFRESH_ENABLED', 'false')
  state.assignments = [{ id: 1, event_id: 1, user_name: 'Volunteer', team_key: 'a', assigned_card_id: 10 },
    { id: 2, event_id: 1, user_name: 'Other team', team_key: 'b', assigned_card_id: 20 }]
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result } = renderHook(() => useRouteStore('/calendar'))
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  state.hold = null
  state.events = [event(1, ['Other team'])]
  state.assignments = state.assignments.slice(1)
  let refresh!: Promise<void>
  act(() => { refresh = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar' }) })
  if (enabled) {
    await act(async () => refresh)
    expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
    await act(async () => release())
  } else {
    await act(async () => { release(); await refresh })
  }
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
  expect(result.current.calendarEvents[0].cardAssignments.map(row => row.assignedCardIds)).toEqual([[20]])
})

test('calendar-service-calendar cannot reuse the first entry readiness while the new settings read is pending', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  let release!: () => void
  state.holds.special_periods = new Promise(resolve => { release = resolve })
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/calendar' } })
  await waitFor(() => expect(state.reads).toContain('special_periods'))
  rerender({ path: '/territory' })
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  delete state.holds.special_periods
  let releaseSettings!: () => void
  state.holds.app_settings = new Promise(resolve => { releaseSettings = resolve })
  const settingsReads = state.reads.filter(table => table === 'app_settings').length
  rerender({ path: '/calendar' })
  await waitFor(() => expect(state.reads.filter(table => table === 'app_settings').length).toBeGreaterThan(settingsReads))
  await act(async () => release())
  expect(result.current.entryRead?.screenReady).toBe(false)
  await act(async () => releaseSettings())
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  expect(result.current.entryRead?.screenReady).toBe(true)
  expect(result.current.error).toBeNull()
})

test.each<Role>(['user', 'leader', 'admin', 'developer'])('%s cold settings and foreground read no business data', async role => {
  const { result } = renderHook(() => useRouteStore('/settings', role))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(state.reads).toEqual(['app_settings'])
  expect(state.discover).not.toHaveBeenCalled()
  expect(result.current.calendarScopeReady).toBe(false)
  state.reads = []
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121_000)
  await act(async () => window.dispatchEvent(new Event('focus')))
  await waitFor(() => expect(state.reads).toEqual(['app_settings']))
  expect(state.discover).not.toHaveBeenCalled()
})

test.each(['false', undefined])('disabled/unset flag (%s) keeps the original full initialization', async value => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', value)
  const { result } = renderHook(() => useRouteStore('/settings'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(state.reads).toContain('calendar_events')
  expect(state.reads).toContain('return_visits')
})

test.each(['/calendar', '/territory', '/zone', '/settings/data'])('leaving cold settings loads %s before declaring it ready', async path => {
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/settings' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.hold = new Promise<void>(resolve => { release = resolve })
  rerender({ path })
  expect(result.current.loading).toBe(true)
  expect(result.current.recipientBaseReady).toBe(false)
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  await act(async () => { release(); await state.hold })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Volunteer', 'Other team'])
  expect(state.reads).toContain('return_visits')
})

test('an unchanged settings round trip preserves the complete snapshot without a second startup', async () => {
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.reads = []
  rerender({ path: '/settings' })
  rerender({ path: '/' })
  await act(async () => {})
  expect(state.reads).toEqual([])
  expect(result.current.calendarEvents).toHaveLength(1)
})

test.each(['realtime:calendar-ready', 'realtime:calendar', 'realtime:place-deletion-recovery', 'realtime:unit-created-recovery', 'participants'])('%s on settings defers reads, then reconciles cancellation and the other team', async trigger => {
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ path: '/settings' }); state.reads = []
  state.events = [event(1, ['Other team'])]
  await act(async () => {
    if (trigger === 'participants') await result.current.refreshCalendarParticipants([1], true)
    else await result.current.refetchSlices(['calendar', 'buildings', 'visits'], { triggeredBy: trigger })
  })
  expect(state.reads).toEqual([])
  let release!: () => void
  state.hold = new Promise<void>(resolve => { release = resolve })
  rerender({ path: '/' })
  expect(result.current.loading).toBe(true)
  expect(result.current.calendarScopeReady).toBe(false)
  expect(result.current.recipientBaseReady).toBe(false)
  await act(async () => { release(); await state.hold })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
})

test.each<Role>(['user', 'leader', 'admin'])('%s full snapshot before connection readiness cannot stand in for catch-up', async role => {
  state.assignments = [{ id: 1, event_id: 1, user_name: 'Volunteer', assigned_card_id: 10 },
    { id: 2, event_id: 1, user_name: 'Other team', assigned_card_id: 20 }]
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result } = renderHook(() => useRouteStore('/', role))
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  state.hold = null; state.events = [event(1, ['Other team'])]; state.assignments = state.assignments.slice(1)
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  await act(async () => { release(); await recovery })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
  expect(result.current.calendarEvents[0].cardAssignments.map(row => row.assignedCardIds)).toEqual([[20]])
  expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(2)
})

test('recipient connection catch-up waits for a slow lightweight calendar without restarting startup', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result } = renderHook(() => useRouteStore('/calendar'))
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  state.hold = null; state.events = [event(1, ['Other team'])]
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  await act(async () => {})
  expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(1)
  await act(async () => { release(); await recovery })
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
  expect(state.reads.filter(table => table === 'calendar_events')).toHaveLength(2)
  expect(state.reads.filter(table => table === 'special_periods')).toHaveLength(1)
})

test.each<Role>(['user', 'admin'])('%s queued connection recovery stops after logout', async role => {
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result, rerender } = renderHook(({ enabled }) => useRouteStore('/', role, enabled), { initialProps: { enabled: true } })
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  let recovery!: Promise<void>
  act(() => { recovery = result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar-ready' }) })
  // Attach rejection handling before releasing the disposed owner.
  const settled = recovery.catch(error => error)
  rerender({ enabled: false })
  const reads = [...state.reads]
  await act(async () => { release(); await settled })
  expect(state.reads).toEqual(reads)
  expect(result.current.calendarEvents).toEqual([])
})

test('failed deferred recovery preserves data but never declares it fresh; retry applies deletion', async () => {
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ path: '/settings' })
  act(() => { result.current.deferBusinessRefresh() })
  state.fail = 'calendar_events'; state.events = []
  rerender({ path: '/' })
  await waitFor(() => expect(result.current.error).toBeTruthy())
  expect(result.current.loading).toBe(false)
  expect(result.current.calendarScopeReady).toBe(false)
  expect(result.current.calendarEvents).toHaveLength(1)
  state.fail = ''
  await act(async () => result.current.refetchAll())
  expect(result.current.error).toBeNull()
  expect(result.current.calendarEvents).toEqual([])
  expect(result.current.calendarScopeReady).toBe(true)
})

test('an explicit post-save refresh is never discarded just because the user entered settings', async () => {
  const { result } = renderHook(() => useRouteStore('/settings'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  state.reads = []
  await act(async () => result.current.refetchSlices(['calendar'], { triggeredBy: 'mutation:calendar' }))
  expect(state.reads).toContain('calendar_events')
})

test('a deferred recovery completed after logout cannot publish readiness or start follow-up reads', async () => {
  const { result, rerender } = renderHook(({ path, enabled }) => useRouteStore(path, 'user', enabled), {
    initialProps: { path: '/settings', enabled: true },
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.hold = new Promise<void>(resolve => { release = resolve })
  rerender({ path: '/', enabled: true })
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  rerender({ path: '/', enabled: false })
  const before = [...state.reads]
  await act(async () => { release(); await state.hold })
  expect(state.reads).toEqual(before)
  expect(result.current.recipientBaseReady).toBe(false)
  expect(result.current.calendarEvents).toEqual([])
  expect(result.current.loading).toBe(false)
})

test('a second change during slow recovery requires a newer read before readiness', async () => {
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/settings' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.hold = new Promise<void>(resolve => { release = resolve })
  rerender({ path: '/' })
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  rerender({ path: '/settings' })
  state.events = [event(1, ['Other team'])]
  act(() => { result.current.deferBusinessRefresh() })
  rerender({ path: '/' })
  expect(result.current.calendarScopeReady).toBe(false)
  await act(async () => { release(); await state.hold })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
  expect(state.reads.filter(table => table === 'calendar_events').length).toBeGreaterThan(1)
})

test('a post-save read superseding deferred recovery cannot leave a permanent loading screen', async () => {
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', 'true')
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path, 'admin'), { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  rerender({ path: '/settings' })
  act(() => { result.current.deferBusinessRefresh() })
  let release!: () => void
  state.hold = new Promise<void>(resolve => { release = resolve })
  state.reads = []
  rerender({ path: '/' })
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  // Full-store refreshes can overlap; use an independent calendar retry to supersede the read.
  state.hold = null
  state.events = [event(1, ['Other team'])]
  await act(async () => { await result.current.retryCalendarRead() })
  await act(async () => { release() })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.error).toBeNull()
  expect(result.current.calendarScopeReady).toBe(true)
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
})

test.each<Role>(['user', 'leader', 'admin'])('%s recovers team reassignment and cancellation without losing the other team', async role => {
  const a = { id: 1, event_id: 1, user_name: 'Volunteer', team_key: 'a', assigned_card_id: 10 }
  const b = { id: 2, event_id: 1, user_name: 'Other team', team_key: 'b', assigned_card_id: 20 }
  state.assignments = [a, b]
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path, role), { initialProps: { path: '/' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  for (const cancelled of [false, true]) {
    rerender({ path: '/settings' })
    state.assignments = cancelled ? [b] : [{ ...a, assigned_card_id: 11 }, b]
    state.reads = []
    await act(async () => result.current.refetchSlices(['calendar'], { triggeredBy: 'realtime:calendar' }))
    expect(state.reads).toEqual([])
    rerender({ path: '/' })
    await waitFor(() => expect(result.current.loading).toBe(false))
    const assignments = result.current.calendarEvents[0].cardAssignments
    expect(assignments.find(row => row.teamKey === 'b')?.assignedCardIds).toEqual([20])
    if (cancelled) expect(assignments.some(row => row.teamKey === 'a')).toBe(false)
    else expect(assignments.find(row => row.teamKey === 'a')?.assignedCardIds).toEqual([11])
  }
})

test.each([false, true])('late settings response (failure=%s) cannot overwrite the next route configuration or error', async failure => {
  let release!: (value: { data: { key: string; value: string }[]; error: null | Error }) => void
  state.settingsReplies = [new Promise(resolve => { release = resolve }), Promise.resolve({ data: [{ key: 'hide_participants_from_users', value: 'true' }], error: null })]
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/settings' } })
  await waitFor(() => expect(state.reads).toContain('app_settings'))
  rerender({ path: '/' })
  await waitFor(() => expect(result.current.globalSettings.hide_participants_from_users).toBe('true'))
  await act(async () => release({ data: [{ key: 'hide_participants_from_users', value: 'false' }], error: failure ? new Error('old request failed') : null }))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.globalSettings.hide_participants_from_users).toBe('true')
  expect(result.current.error).toBeNull()
})

test.each<Role>(['user', 'leader', 'admin', 'developer'])('%s mobile calendar entry skips unused business slices until detail is requested', async role => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  state.holds.return_visits = new Promise(() => {})
  const { result } = renderHook(() => useRouteStore('/calendar', role))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.entryRead?.screenReady).toBe(true)
  expect(result.current.entryRead?.detailsReady).toBe(false)
  expect(state.discover).not.toHaveBeenCalled()
  expect(new Set(state.reads)).toEqual(new Set(['calendar_events', 'event_card_assignments', 'event_card_assignment_cards', 'app_settings', 'special_periods']))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Volunteer', 'Other team'])
})

test('calendar detail promotion waits for resources and preserves every team; cancellation during the wait wins', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', 'true')
  state.assignments = [{ id: 1, event_id: 1, user_name: 'Volunteer', team_key: 'a', assigned_card_id: 10 },
    { id: 2, event_id: 1, user_name: 'Other team', team_key: 'b', assigned_card_id: 20 }]
  const { result } = renderHook(() => useRouteStore('/calendar', 'admin'))
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  let release!: () => void
  state.holds.event_restaurant_assignments = new Promise(resolve => { release = resolve })
  act(() => result.current.entryRead!.request())
  await waitFor(() => expect(state.reads).toContain('event_restaurant_assignments'))
  expect(result.current.entryRead?.detailsReady).toBe(false)
  expect(result.current.entryRead?.screenReady).toBe(true)
  state.events = [event(1, ['Other team'])]; state.assignments = state.assignments.slice(1)
  await act(async () => { await result.current.refetchSlices(['calendar'], { triggeredBy: 'mutation:calendar:participant-removal' }) })
  await act(async () => release())
  await waitFor(() => expect(result.current.entryRead?.detailsReady).toBe(true))
  expect(result.current.calendarEvents[0].applicants).toEqual(['Other team'])
  expect(result.current.calendarEvents[0].cardAssignments.map(row => row.assignedCardIds)).toEqual([[20]])
})

test('my-service entry starts independent reads before calendar/discovery finishes, but waits for all visible assignments', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result } = renderHook(() => useRouteStore('/territory'))
  await waitFor(() => expect(state.reads).toContain('event_restaurant_assignments'))
  expect(state.reads).toContain('service_sessions')
  expect(state.reads).toContain('return_visits')
  expect(result.current.entryRead?.screenReady).toBe(false)
  await act(async () => release())
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.entryRead?.screenReady).toBe(true)
  for (const unused of ['special_periods', 'restaurant_requests', 'visit_histories', 'card_boundaries', 'buildings']) expect(state.reads).not.toContain(unused)
})

test.each(['event_restaurant_assignments', 'event_informal_assignments', 'service_sessions'])('a failed %s never makes an incomplete my-service entry ready', async table => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_ROUTE_STARTUP_READY_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
  state.fail = table
  const { result } = renderHook(() => useRouteStore('/territory'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.entryRead?.screenReady).toBe(false)
  expect(result.current.entryRead?.detailsReady).toBe(false)
  expect(result.current.error).toBeTruthy()
})

test('entry optimization is independent of settings optimization and never bootstraps cards from a month-only read', async () => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', 'false')
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  const { result } = renderHook(() => useRouteStore('/calendar'))
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  expect(state.reads).not.toContain('cards')
  expect(state.discover).not.toHaveBeenCalled()
})

test('failed detail promotion offers retry while retaining the month screen', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_ROUTE_STARTUP_READY_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
  const { result } = renderHook(() => useRouteStore('/calendar'))
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  state.fail = 'event_restaurant_assignments'
  act(() => result.current.entryRead!.request())
  await waitFor(() => expect(result.current.entryRead?.error).toBe(true))
  expect(result.current.entryRead?.screenReady).toBe(true)
  expect(result.current.entryRead?.detailsReady).toBe(false)
  state.fail = ''
  await act(async () => result.current.entryRead!.retry())
  expect(result.current.entryRead?.detailsReady).toBe(true)
})

test('leaving a partial calendar for zone waits for its complete snapshot, not the calendar readiness', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/calendar' } })
  await waitFor(() => expect(result.current.loading).toBe(false))
  let release!: () => void
  state.holds.return_visits = new Promise(resolve => { release = resolve })
  rerender({ path: '/zone' })
  expect(result.current.loading).toBe(true)
  await waitFor(() => expect(state.reads).toContain('return_visits'))
  await act(async () => release())
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.entryRead).toBeNull()
})

test('a partial startup finishing after logout does not expose the cancelled session', async () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  let release!: () => void
  state.hold = new Promise(resolve => { release = resolve })
  const { result, rerender } = renderHook(({ enabled }) => useRouteStore('/calendar', 'user', enabled), { initialProps: { enabled: true } })
  await waitFor(() => expect(state.reads).toContain('calendar_events'))
  rerender({ enabled: false })
  const before = [...state.reads]
  await act(async () => release())
  expect(state.reads).toEqual(before)
  expect(result.current.entryRead?.screenReady).toBe(false)
  expect(result.current.calendarEvents).toEqual([])
})

test.each([false, true])('a late calendar entry (failure=%s) cannot replace a newer my-service readiness', async failure => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  let release!: () => void
  state.holds.special_periods = new Promise(resolve => { release = resolve })
  const { result, rerender } = renderHook(({ path }) => useRouteStore(path), { initialProps: { path: '/calendar' } })
  await waitFor(() => expect(state.reads).toContain('special_periods'))
  rerender({ path: '/territory' })
  await waitFor(() => expect(result.current.entryRead?.screenReady).toBe(true))
  if (failure) state.fail = 'special_periods'
  await act(async () => release())
  expect(result.current.entryRead?.screenReady).toBe(true)
  expect(result.current.error).toBeNull()
  expect(result.current.loading).toBe(false)
})
