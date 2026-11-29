import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStore } from './useStore'
import { sharedReadFailureGuardEnabled } from './sharedReadFailureGuard'
import { SupersededReadError } from './supersededRead'

type Response = { data: Record<string, unknown>[] | null; error: unknown }
const db = vi.hoisted(() => ({ responses: new Map<string, Promise<Response>[]>(), writes: [] as string[], reads: [] as string[], rpc: vi.fn(), upload: vi.fn() }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/toast', () => ({ showToast: toast }))
vi.mock('./territorySync', () => ({ fetchTerritoryClock: async () => null, fetchChangedBuildings: vi.fn(), fetchBuildingRecoveryIndex: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: {
  rpc: db.rpc,
  storage: { from: () => ({ upload: db.upload, getPublicUrl: () => ({ data: { publicUrl: 'https://example.test/test.webp' } }) }) },
  from: (table: string) => {
    const chain: Record<string, unknown> = {}
    let writing = false, lookup = false
    for (const key of ['select', 'order', 'range', 'eq', 'in', 'is', 'gte', 'lte', 'neq']) chain[key] = () => chain
    chain.single = () => chain
    chain.limit = () => { lookup = table === 'cards'; return chain }
    for (const key of ['insert', 'update', 'upsert', 'delete']) chain[key] = () => { writing = true; return chain }
    chain.then = (resolve: (r: Response) => unknown, reject: (e: unknown) => unknown) => {
      ;(writing ? db.writes : db.reads).push(table)
      return (writing ? Promise.resolve({ data: [{ id: 1 }], error: null })
        : db.responses.get(table)?.shift() ?? Promise.resolve({ data: lookup ? [{ id: 1 }] : [], error: null })).then(resolve, reject)
    }
    return chain
  },
} }))
const good = (data: Record<string, unknown>[]): Response => ({ data, error: null })
const bad: Response = { data: null, error: { code: '503', message: 'temporary failure' } }
function enqueue(table: string, response: Response | Promise<Response>) {
  const queue = db.responses.get(table) ?? []
  queue.push(Promise.resolve(response)); db.responses.set(table, queue)
}
const resources = {
  informal_assets: [{ id: 1, name: 'Place', image_url: '', uploaded_by: 'A' }],
  event_informal_assignments: [{ id: 1, event_id: 10, user_name: 'A', asset_id: 1 }],
  event_restaurant_assignments: [{ id: 2, event_id: 10, user_name: 'B', building_id: 2 }],
  informal_groups: [{ id: 1, name: 'Group', position: 0 }],
}
const seedResources = () => { for (const [table, rows] of Object.entries(resources)) enqueue(table, good(rows)) }
const resourceSnapshot = (store: ReturnType<typeof useStore>) => [store.informalAssets, store.eventInformalAssignments, store.eventRestaurantAssignments, store.informalGroups]
beforeEach(() => {
  db.rpc.mockResolvedValue({ data: [], error: null })
  db.upload.mockResolvedValue({ data: {}, error: null })
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'true')
  vi.stubEnv('VITE_RECENT_SESSIONS_ENABLED', 'false')
  vi.stubEnv('VITE_CALENDAR_WINDOW_ENABLED', 'false')
  vi.stubEnv('VITE_ASSIGNMENT_REVISION_ENABLED', 'false')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); db.responses.clear(); db.writes = []; db.reads = []; vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); localStorage.clear() })

test.each([[undefined, undefined, false], [undefined, 'true', true], ['true', 'false', true], ['false', 'true', false]] as const)(
  'failure guard gate flag=%s demo=%s', (flag, demo, expected) => {
    vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', flag); vi.stubEnv('VITE_DEMO_MODE', demo)
    expect(sharedReadFailureGuardEnabled()).toBe(expected)
  })

test.each(Object.keys(resources))('resources preserve the entire snapshot when %s fails, but accept a successful empty response', async table => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  seedResources()
  await act(async () => { await result.current.refetchSlices(['resources']) })
  const before = resourceSnapshot(result.current)
  expect(before.every(rows => rows.length === 1)).toBe(true)
  enqueue(table, bad)
  await act(async () => { await expect(result.current.refetchSlices(['resources'])).rejects.toThrow() })
  expect(resourceSnapshot(result.current)).toEqual(before)
  await act(async () => { await result.current.refetchSlices(['resources']) })
  expect(resourceSnapshot(result.current)).toEqual([[], [], [], []])
})

test.each([
  ['communication', 'notices', 'notices', { id: 1, title: 'Notice', content: '', priority: 'normal' }],
  ['specialPeriods', 'special_periods', 'specialPeriods', { id: 1, label: 'Period', start_date: '2026-11-01', end_date: '2026-12-31', color: '#ffffff' }],
  ['visits', 'service_sessions', 'serviceSessions', { id: 1, user_name: 'A', role: 'developer', status: 'active' }],
] as const)('%s failure preserves previous rows and does not hide successful deletion', async (slice, table, field, row) => {
  const { result } = renderHook(() => useStore(false, 'developer'))
  enqueue(table, good([row]))
  await act(async () => { await result.current.refetchSlices([slice]) })
  const before = result.current[field]
  expect(before).toHaveLength(1)
  enqueue(table, bad)
  await act(async () => { await expect(result.current.refetchSlices([slice])).rejects.toThrow() })
  expect(result.current[field]).toEqual(before)
  await act(async () => { await result.current.refetchSlices([slice]) })
  expect(result.current[field]).toEqual([])
})

test.each(['event_card_assignments', 'event_card_assignment_cards'])('full calendar keeps its complete snapshot when %s fails without window mode', async table => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  enqueue('calendar_events', good([{ id: 10, event_date: '2026-11-30', time: '10:00', title: 'Before' }]))
  enqueue('event_card_assignments', good([{ id: 1, event_id: 10, user_name: 'B', card_id: 2 }]))
  enqueue('event_card_assignment_cards', good([{ assignment_id: 1, card_id: 2 }]))
  await act(async () => { await result.current.refetchSlices(['calendar']) })
  const before = result.current.calendarEvents
  expect(before).toHaveLength(1)
  enqueue(table, bad)
  await act(async () => { await expect(result.current.refetchSlices(['calendar'])).rejects.toThrow() })
  expect(result.current.calendarEvents).toEqual(before)
  await act(async () => { await result.current.refetchSlices(['calendar']) })
  expect(result.current.calendarEvents).toEqual([])
})

test('settings failure keeps values; successful deletion removes the setting', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  enqueue('app_settings', good([{ key: 'maintenance_message', value: 'Keep this' }]))
  await act(async () => { await result.current.refetchSlices(['system']) })
  const before = result.current.globalSettings
  enqueue('app_settings', bad)
  await act(async () => { await expect(result.current.refetchSlices(['system'])).rejects.toThrow() })
  expect(result.current.globalSettings).toEqual(before)
  await act(async () => { await result.current.refetchSlices(['system']) })
  expect(result.current.globalSettings.maintenance_message).toBeUndefined()
})

test('committed place save keeps completion and retries only the failed read', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  seedResources()
  await act(async () => { await result.current.refetchSlices(['resources']) })
  const before = resourceSnapshot(result.current)
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.createInformalPlace({ name: 'New', lat: 37, lng: 127, createdBy: 'A' })).resolves.toBe(true) })
  expect(db.writes).toEqual(['informal_assets'])
  expect(resourceSnapshot(result.current)).toEqual(before)
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('변경은 저장됐지만'), 'error', expect.objectContaining({ onClick: expect.any(Function) }))
  enqueue('informal_assets', good([...resources.informal_assets, { ...resources.informal_assets[0], id: 2, name: 'New' }]))
  await act(async () => { toast.mock.calls.at(-1)![2].onClick() })
  await waitFor(() => expect(result.current.informalAssets).toHaveLength(2))
  expect(db.writes).toEqual(['informal_assets'])
})

test('committed period creation closes successfully; retry reads without creating another period', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  const old = { id: 1, label: 'Old', start_date: '2026-11-01', end_date: '2026-12-31', color: '#ffffff' }
  enqueue('special_periods', good([old]))
  await act(async () => { await result.current.refetchSlices(['specialPeriods']) })
  enqueue('special_periods', bad)
  await act(async () => { await expect(result.current.createSpecialPeriod({ label: 'New', startDate: '2026-11-01', endDate: '2026-12-31', color: '#ffffff' })).resolves.toBe(true) })
  expect(result.current.specialPeriods.map(p => p.label)).toEqual(['Old'])
  enqueue('special_periods', good([old, { ...old, id: 2, label: 'New' }]))
  await act(async () => { toast.mock.calls.at(-1)![2].onClick() })
  await waitFor(() => expect(result.current.specialPeriods.map(p => p.label)).toEqual(['Old', 'New']))
  expect(db.writes).toEqual(['special_periods'])
})

test('committed delete completes despite read failure; read-only retry removes it without repeating deletion', async () => {
  localStorage.setItem('auth_token', 'review-token')
  const { result } = renderHook(() => useStore(false, 'admin'))
  seedResources()
  await act(async () => { await result.current.refetchSlices(['resources']) })
  const before = resourceSnapshot(result.current)
  db.rpc.mockResolvedValue({ data: '', error: null })
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.deleteInformalAsset(1)).resolves.toBe(true) })
  expect(resourceSnapshot(result.current)).toEqual(before)
  expect(db.rpc).toHaveBeenCalledTimes(1)
  expect(db.rpc).toHaveBeenCalledWith('delete_informal_asset_secure_v2', { p_token: 'review-token', p_asset_id: 1 })
  await act(async () => { toast.mock.calls.at(-1)![2].onClick() })
  await waitFor(() => expect(result.current.informalAssets).toEqual([]))
  expect(db.rpc).toHaveBeenCalledTimes(1)
})

test('committed photo upload remains done after failed read and never uploads again on retry', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  seedResources()
  await act(async () => { await result.current.refetchSlices(['resources']) })
  const before = resourceSnapshot(result.current)
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.uploadInformalAsset({ file: new File(['test'], 'test.webp'), name: 'Photo', uploadedBy: 'A' })).resolves.toMatchObject({ ok: true }) })
  expect(resourceSnapshot(result.current)).toEqual(before)
  await act(async () => { toast.mock.calls.at(-1)![2].onClick() })
  await waitFor(() => expect(result.current.informalAssets).toEqual([]))
  expect(db.upload).toHaveBeenCalledTimes(1)
  expect(db.writes).toEqual(['informal_assets'])
})

test('rejected delete is not reported as completed and never offers a committed-write retry', async () => {
  localStorage.setItem('auth_token', 'review-token')
  const { result } = renderHook(() => useStore(false, 'admin'))
  db.rpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } })
  await act(async () => { await expect(result.current.deleteInformalAsset(1)).resolves.toBe(false) })
  expect(db.reads).toEqual([])
  expect(toast.mock.calls.some(call => call[2]?.onClick)).toBe(false)
})

test.each([0, 1, 2])('bulk delete reports %s confirmed completions, keeps failures, and retries only reads', async saved => {
  localStorage.setItem('auth_token', 'review-token')
  const { result } = renderHook(() => useStore(false, 'admin'))
  for (let i = 0; i < 2; i++) db.rpc.mockResolvedValueOnce(i < saved
    ? { data: '', error: null } : { data: null, error: { message: 'permission denied' } })
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.deleteInformalAssets([1, 2])).resolves.toEqual({ failed: [1, 2].slice(saved) }) })
  const notice = toast.mock.calls.at(-1)!
  expect(notice[0]).toContain(saved === 2 ? '변경은 저장됐지만' : `${saved}개 완료, ${2 - saved}개 실패`)
  await act(async () => { notice[2].onClick() })
  expect(db.rpc).toHaveBeenCalledTimes(2)
})

test('initial failure does not mark the store ready; foreground failure preserves loaded data and reports failure', async () => {
  enqueue('event_restaurant_assignments', bad)
  const { result } = renderHook(() => useStore(true, 'admin'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.error).toBeTruthy()
  seedResources()
  await act(async () => { await result.current.refetchAll() })
  expect(result.current.error).toBeNull()
  const before = resourceSnapshot(result.current)
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.refetchAll(true)).rejects.toThrow() })
  expect(resourceSnapshot(result.current)).toEqual(before)
  expect(result.current.error).toBeNull()
  expect(toast).toHaveBeenCalledWith(expect.any(String), 'error')
})

test('a failed latest read does not allow a delayed pre-cancellation snapshot to return', async () => {
  const { result } = renderHook(() => useStore(false, 'admin'))
  seedResources(); await act(async () => { await result.current.refetchSlices(['resources']) })
  let release!: (value: Response) => void
  enqueue('event_restaurant_assignments', new Promise<Response>(resolve => { release = resolve }))
  let old!: Promise<unknown>
  act(() => { old = result.current.refetchSlices(['resources']).catch(error => error) })
  await waitFor(() => expect(release).toBeTypeOf('function'))
  await act(async () => { await result.current.refetchSlices(['resources']) })
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(result.current.refetchSlices(['resources'])).rejects.toThrow() })
  await act(async () => { release(good(resources.event_restaurant_assignments)); expect(await old).toBeInstanceOf(SupersededReadError) })
  expect(result.current.eventRestaurantAssignments).toEqual([])
})

test('explicit off preserves the legacy fallback; failure protection does not require freshness', async () => {
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'false')
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  const first = renderHook(() => useStore(false, 'admin'))
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await first.result.current.refetchSlices(['resources']) })
  first.unmount()
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'false')
  const second = renderHook(() => useStore(false, 'admin'))
  enqueue('event_restaurant_assignments', bad)
  await act(async () => { await expect(second.result.current.refetchSlices(['resources'])).rejects.toThrow() })
})
