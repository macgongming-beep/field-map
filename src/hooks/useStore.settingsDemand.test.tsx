import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStore } from './useStore'
import type { Role } from '../types'

const state = vi.hoisted(() => ({
  reads: [] as string[], events: [] as Record<string, unknown>[], assignments: [] as Record<string, unknown>[],
  hold: null as Promise<void> | null, fail: '', discover: vi.fn(),
  settingsReplies: [] as Promise<{ data: { key: string; value: string }[]; error: null | Error }>[],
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
        : table === 'event_card_assignments' ? [...state.assignments] : lookup ? [{ id: 1 }] : []
      const hold = table === 'calendar_events' ? state.hold : null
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
    undefined, undefined, { scope: 'none', entry: path }, { pathname: path, search: '' })
}
beforeEach(() => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_RECIPIENT_BUILDING_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_RECIPIENT_CARD_SCOPE_ENABLED', 'true')
  vi.stubEnv('VITE_SCOPED_VISIT_HISTORY_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'true')
  state.reads = []; state.events = [event(1, ['Volunteer', 'Other team'])]; state.assignments = []
  state.hold = null; state.fail = ''; state.discover.mockReset().mockResolvedValue(undefined)
  state.settingsReplies = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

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

test.each(['realtime:calendar', 'realtime:place-deletion-recovery', 'realtime:unit-created-recovery', 'participants'])('%s on settings defers reads, then reconciles cancellation and the other team', async trigger => {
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
