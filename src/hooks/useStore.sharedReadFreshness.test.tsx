import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStore } from './useStore'
import { SupersededReadError } from './supersededRead'
import { sharedReadFreshnessEnabled } from './sharedReadFreshness'

type Response = { data: Record<string, unknown>[] | null; error: unknown }
const db = vi.hoisted(() => ({ responses: new Map<string, Promise<Response>[]>(), reads: [] as string[], writes: [] as string[] }))
const summaries = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/cardSummaries', () => ({ fetchCardSummaries: summaries }))
vi.mock('../lib/toast', () => ({ showToast: toast }))
vi.mock('./territorySync', () => ({ fetchTerritoryClock: async () => '2026-11-30T00:00:00Z', fetchChangedBuildings: vi.fn(), fetchBuildingRecoveryIndex: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: {
  rpc: async () => ({ data: [], error: null }),
  from: (table: string) => {
    const chain: Record<string, unknown> = {}
    let lookup = false
    let writing = false
    for (const method of ['select', 'order', 'range', 'eq', 'in', 'is', 'gte', 'lte', 'neq']) chain[method] = () => chain
    chain.limit = () => { lookup = true; return chain }
    for (const method of ['insert', 'upsert', 'delete', 'update']) chain[method] = () => { writing = true; return chain }
    chain.then = (resolve: (response: Response) => unknown, reject: (error: unknown) => unknown) => {
      ;(writing ? db.writes : db.reads).push(table)
      const response = writing ? Promise.resolve({ data: [{ id: 1 }], error: null })
        : db.responses.get(table)?.shift() ?? Promise.resolve({ data: lookup ? [{ id: 1 }] : [], error: null })
      return response.then(resolve, reject)
    }
    return chain
  },
} }))

function enqueue(table: string, response: Response | Promise<Response>) {
  const queue = db.responses.get(table) ?? []
  queue.push(Promise.resolve(response))
  db.responses.set(table, queue)
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const assignment = (id: number, user: string) => ({ id, event_id: 10, user_name: user, building_id: 20 + id, asset_id: 30 + id })
const card = (users: string[]) => ({ id: 1, name: 'Card', status: '진행중', card_assignments: users.map(user_name => ({ user_name })) })
const activeSession = { id: 1, user_name: 'Admin', role: 'admin', status: 'active', ended_at: null, service_date: '2026-11-30' }

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'true')
  vi.stubEnv('VITE_RECENT_SESSIONS_ENABLED', 'true')
  vi.stubEnv('VITE_ASSIGNMENT_REVISION_ENABLED', 'false')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  summaries.mockResolvedValue([])
})
afterEach(() => {
  cleanup(); db.responses.clear(); db.reads = []; db.writes = []
  vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); localStorage.clear()
})

test.each([
  [undefined, undefined, false], [undefined, 'true', true], ['false', 'true', false],
  ['true', 'false', true], ['false', 'false', false],
] as const)('freshness gate flag=%s demo=%s', (flag, demo, expected) => {
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', flag)
  vi.stubEnv('VITE_DEMO_MODE', demo)
  expect(sharedReadFreshnessEnabled()).toBe(expected)
})

test.each(['user', 'leader', 'admin', 'developer'] as const)('actual endServiceSession cannot be resurrected by delayed visits (%s)', async role => {
  enqueue('service_sessions', { data: [activeSession], error: null })
  const { result } = renderHook(() => useStore(true, role, undefined, undefined, 'Admin'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  db.reads = []
  const old = deferred<Response>()
  enqueue('service_sessions', old.promise)
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['visits'], { triggeredBy: 'foreground' }).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain('service_sessions'))
  enqueue('service_sessions', { data: [{ ...activeSession, status: 'ended', ended_at: '2026-11-30T01:00:00Z' }], error: null })
  await act(async () => { await result.current.endServiceSession(1) })
  expect(result.current.serviceSessions[0]?.status).toBe('ended')
  await act(async () => { old.resolve({ data: [activeSession], error: null }); expect(await pending).toBeInstanceOf(SupersededReadError) })
  expect(result.current.serviceSessions[0]?.status).toBe('ended')
  expect(db.writes.filter(table => table === 'service_sessions')).toHaveLength(1)
})

test('actual card unassignment preserves the other team despite a delayed read', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  enqueue('cards', { data: [card(['A', 'B'])], error: null })
  await act(async () => { await result.current.refetchSlices(['cards']) })
  const old = deferred<Response>()
  enqueue('cards', old.promise)
  db.reads = []
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['cards'], { triggeredBy: 'foreground' }).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain('cards'))
  enqueue('cards', { data: [card(['B'])], error: null })
  await act(async () => { await result.current.toggleUserOnCard(1, 'A') })
  expect(result.current.cards[0].assignedUsers).toEqual(['B'])
  await act(async () => { old.resolve({ data: [card(['A', 'B'])], error: null }); expect(await pending).toBeInstanceOf(SupersededReadError) })
  expect(result.current.cards[0].assignedUsers).toEqual(['B'])
  expect(db.writes).toEqual(['card_assignments'])
})

test.each(['restaurant', 'informal'] as const)('actual %s reassignment then cancellation preserves the other team', async kind => {
  const table = `event_${kind}_assignments`
  const property = kind === 'restaurant' ? 'eventRestaurantAssignments' : 'eventInformalAssignments'
  const { result } = renderHook(() => useStore(false, 'admin'))
  enqueue(table, { data: [assignment(1, 'A'), assignment(2, 'B')], error: null })
  await act(async () => { await result.current.refetchSlices(['resources']) })
  for (const action of ['change', 'cancel'] as const) {
    const previous = action === 'change' ? [assignment(1, 'A'), assignment(2, 'B')] : [assignment(1, 'C'), assignment(2, 'B')]
    const next = action === 'change' ? [assignment(1, 'C'), assignment(2, 'B')] : [assignment(2, 'B')]
    const old = deferred<Response>()
    enqueue(table, old.promise)
    db.reads = []
    let pending!: Promise<unknown>
    act(() => { pending = result.current.refetchSlices(['resources'], { triggeredBy: 'foreground' }).catch(error => error) })
    await waitFor(() => expect(db.reads).toContain(table))
    enqueue(table, { data: next, error: null })
    await act(async () => {
      if (action === 'cancel') {
        if (kind === 'restaurant') await result.current.removeRestaurantAssignment(1)
        else await result.current.removeInformalAssignment(1)
      } else if (kind === 'restaurant') {
        await result.current.assignRestaurantToUser({ eventId: 10, userName: 'C', buildingId: 21, assignedBy: 'Admin' })
      } else {
        await result.current.assignInformalToUser({ eventId: 10, userName: 'C', assetId: 31, assignedBy: 'Admin' })
      }
    })
    const fresh = result.current[property]
    expect(fresh.map(row => row.userName)).toEqual(next.map(row => row.user_name))
    await act(async () => { old.resolve({ data: previous, error: null }); expect(await pending).toBeInstanceOf(SupersededReadError) })
    expect(result.current[property]).toEqual(fresh)
  }
  expect(db.writes).toEqual([table, table])
})

test('guard is checked again after slow card summaries, not only after card rows', async () => {
  vi.stubEnv('VITE_BUILDING_DEMAND_ENABLED', 'true')
  const { result } = renderHook(() => useStore(false, 'admin', undefined, undefined, 'Admin', 'home'))
  const old = deferred<unknown[]>()
  summaries.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ id: 1, progress: 90 }])
  enqueue('cards', { data: [card(['A'])], error: null })
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['cards']).catch(error => error) })
  await waitFor(() => expect(summaries).toHaveBeenCalledTimes(1))
  enqueue('cards', { data: [card(['B'])], error: null })
  await act(async () => { await result.current.refetchSlices(['cards']) })
  await act(async () => { old.resolve([{ id: 1, progress: 10 }]); expect(await pending).toBeInstanceOf(SupersededReadError) })
  expect(result.current.cards[0]).toMatchObject({ progress: 90, assignedUsers: ['B'] })
})

test.each(['cards', 'resources', 'serviceSessions'] as const)('dispose invalidates pending %s', async slice => {
  const table = { cards: 'cards', resources: 'event_restaurant_assignments', serviceSessions: 'service_sessions' }[slice]
  const { result, unmount } = renderHook(() => useStore(false, 'admin'))
  const old = deferred<Response>()
  enqueue(table, old.promise)
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices([slice]).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain(table))
  unmount()
  old.resolve({ data: [], error: null })
  expect(await pending).toBeInstanceOf(SupersededReadError)
})

test('a failed newer session read cannot authorize the older active response', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  enqueue('service_sessions', { data: [{ ...activeSession, status: 'ended' }], error: null })
  await act(async () => { await result.current.refetchSlices(['serviceSessions']) })
  const old = deferred<Response>()
  enqueue('service_sessions', old.promise)
  db.reads = []
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['serviceSessions']).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain('service_sessions'))
  enqueue('service_sessions', { data: null, error: new Error('offline') })
  await act(async () => { await expect(result.current.refetchSlices(['serviceSessions'])).rejects.toThrow('Service session data load failed') })
  await act(async () => { old.resolve({ data: [activeSession], error: null }); expect(await pending).toBeInstanceOf(SupersededReadError) })
  expect(result.current.serviceSessions[0].status).toBe('ended')
})

test('place-deletion patch invalidates an older restaurant assignment response', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  const rows = [assignment(1, 'A'), assignment(2, 'B')]
  enqueue('event_restaurant_assignments', { data: rows, error: null })
  await act(async () => { await result.current.refetchSlices(['resources']) })
  const old = deferred<Response>()
  enqueue('event_restaurant_assignments', old.promise)
  db.reads = []
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['resources']).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain('event_restaurant_assignments'))
  act(() => { result.current.applyPlaceDeletionSignal({ id: 1, targetType: 'building', buildingId: 21, unitId: null, unitIds: [], returnVisitIds: [] }) })
  expect(result.current.eventRestaurantAssignments.map(row => row.userName)).toEqual(['B'])
  await act(async () => { old.resolve({ data: rows, error: null }); expect(await pending).toBeInstanceOf(SupersededReadError) })
  expect(result.current.eventRestaurantAssignments.map(row => row.userName)).toEqual(['B'])
})

test.each([['true', 'false'], ['false', undefined]] as const)('explicit opt-out preserves old behavior (demo=%s flag=%s)', async (demo, flag) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', flag)
  const { result } = renderHook(() => useStore(false, 'admin'))
  const old = deferred<Response>()
  enqueue('cards', old.promise)
  let pending!: Promise<unknown>
  act(() => { pending = result.current.refetchSlices(['cards']).catch(error => error) })
  await waitFor(() => expect(db.reads).toContain('cards'))
  enqueue('cards', { data: [card(['B'])], error: null })
  await act(async () => { await result.current.refetchSlices(['cards']) })
  await act(async () => { old.resolve({ data: [card(['A'])], error: null }); await pending })
  expect(result.current.cards[0].assignedUsers).toEqual(['A'])
})

test('bulk card writes wait for one fresh batch without publishing the superseded snapshot', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  const old = deferred<Response>(), latest = deferred<Response>()
  enqueue('cards', old.promise)
  enqueue('cards', latest.promise)
  let first!: Promise<void>, second!: Promise<void>
  let completed = 0
  act(() => { first = result.current.setCardLeaders(1, ['Leader'], { silentSuccess: true }).then(() => { completed++ }) })
  await waitFor(() => expect(db.reads.filter(t => t === 'cards')).toHaveLength(1))
  act(() => { second = result.current.setCardLeaders(2, ['Leader'], { silentSuccess: true }).then(() => { completed++ }) })
  await waitFor(() => expect(db.writes.filter(t => t === 'card_leader_assignments')).toHaveLength(4))
  await act(async () => { old.resolve({ data: [card(['Old'])], error: null }) })
  await waitFor(() => expect(db.reads.filter(t => t === 'cards')).toHaveLength(2))
  expect(completed).toBe(0)
  expect(result.current.cards).toEqual([])
  await act(async () => { latest.resolve({ data: [card(['Latest'])], error: null }); await Promise.all([first, second]) })
  expect(completed).toBe(2)
  expect(result.current.cards[0].assignedUsers).toEqual(['Latest'])
  expect(db.writes.filter(t => t === 'cards')).toHaveLength(2)
})

test('unrelated deletion retries only the read after committed informal creation', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  const old = deferred<Response>()
  enqueue('informal_assets', old.promise)
  enqueue('informal_assets', { data: [{ id: 1, name: 'Place' }], error: null })
  enqueue('event_restaurant_assignments', { data: [assignment(1, 'A'), assignment(2, 'B')], error: null })
  enqueue('event_restaurant_assignments', { data: [assignment(2, 'B')], error: null })
  let saved!: Promise<boolean>
  act(() => { saved = result.current.createInformalPlace({ name: 'Place', createdBy: 'Admin', lat: 37, lng: 127 }) })
  await waitFor(() => expect(db.reads).toContain('informal_assets'))
  act(() => { result.current.applyPlaceDeletionSignal({ id: 1, targetType: 'building', buildingId: 21, unitId: null, unitIds: [], returnVisitIds: [] }) })
  await act(async () => { old.resolve({ data: [{ id: 1, name: 'Old' }], error: null }); expect(await saved).toBe(true) })
  expect(db.writes).toEqual(['informal_assets'])
  expect(result.current.informalAssets[0].name).toBe('Place')
  expect(result.current.eventRestaurantAssignments.map(a => a.userName)).toEqual(['B'])
})

test.each(['disable', 'unmount'])('initial read never retries after %s', async action => {
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', 'false')
  const old = deferred<Response>()
  enqueue('event_restaurant_assignments', old.promise)
  const { rerender, unmount } = renderHook(({ enabled }) => useStore(enabled, 'admin'), { initialProps: { enabled: true } })
  await waitFor(() => expect(db.reads).toContain('event_restaurant_assignments'))
  if (action === 'disable') rerender({ enabled: false })
  else unmount()
  const before = [...db.reads]
  await act(async () => { old.resolve({ data: [], error: null }); await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(db.reads).toEqual(before)
  expect(db.writes).toEqual([])
})

test('an old mutation callback cannot read after account replacement', async () => {
  const { result, rerender } = renderHook(({ name }) => useStore(false, 'admin', undefined, undefined, name), { initialProps: { name: 'A' } })
  const oldSave = result.current.setCardLeaders
  rerender({ name: 'B' })
  await act(async () => { await expect(oldSave(1, ['Leader'])).rejects.toBeInstanceOf(SupersededReadError) })
  expect(db.reads).toEqual([])
})
