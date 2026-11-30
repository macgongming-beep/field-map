import { afterEach, beforeEach, expect, test, vi } from 'vitest'
const state = vi.hoisted(() => ({ token: 'session', rows: {} as Record<string, Record<string, unknown>[]>, prefetch: vi.fn(), assignments: vi.fn(), scopeIds: vi.fn(), invalidate: vi.fn(), rpc: vi.fn(), previewOptions: [] as unknown[] }))
vi.mock('./authToken', () => ({ getAuthToken: () => state.token }))
vi.mock('./recipientPreview', () => ({ createRecipientPreview: (_name: string, options: unknown) => { state.previewOptions.push(options); return ({
  assignments: state.assignments,
  assignmentCardIds: async (knownIds?: readonly number[]) => {
    state.scopeIds(knownIds)
    return (await state.assignments()).flatMap((event: CalendarEvent) => event.cardAssignments.flatMap(row => row.assignedCardIds ?? (row.assignedCardId == null ? [] : [row.assignedCardId])))
  },
  reader: { prefetch: state.prefetch, invalidate: state.invalidate }, dispose: vi.fn(),
}) } }))
vi.mock('./supabase', () => ({ supabase: { rpc: state.rpc, from: (table: string) => {
  let rows = state.rows[table] ?? []
  const q = {
    select: () => q, order: () => q,
    eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return q },
    is: (key: string, value: unknown) => { rows = rows.filter((row) => (row[key] ?? null) === value); return q },
    or: (filter: string) => {
      const since = /service_date\.gte\.([^,]+)/.exec(filter)?.[1]
      expect(filter).toBe(`and(status.eq.active,ended_at.is.null),service_date.gte.${since},and(service_date.is.null,started_at.gte.${since})`)
      rows = rows.filter(row => (row.status === 'active' && row.ended_at == null)
        || (typeof row.service_date === 'string' && row.service_date >= since!)
        || (row.service_date == null && typeof row.started_at === 'string' && row.started_at >= since!))
      return q
    },
    in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return q },
    range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
  }
  return q
} } }))
import { createRecipientStoreReader, recipientStoreEnabled } from './recipientStore'
import type { CalendarEvent } from '../types'
import { returnDetailRetentionEnabled } from './returnDetailRetention'

afterEach(() => vi.unstubAllEnvs())

test('retained maps include recent ended and assigned session cards but not other users or old ended sessions', async () => {
  vi.stubEnv('VITE_PERSONAL_MAP_RETENTION_ENABLED', 'true')
  state.rows.service_sessions = [
    { user_name: 'me', primary_card_id: 1, assigned_card_id: 2, status: 'ended', service_date: '2099-01-01' },
    { user_name: 'me', primary_card_id: 3, status: 'ended', service_date: null, started_at: '2099-01-01' },
    { user_name: 'me', primary_card_id: 4, assigned_card_id: 5, status: 'active', ended_at: null, service_date: '2000-01-01' },
    { user_name: 'other', primary_card_id: 6, status: 'active', ended_at: null },
    { user_name: 'me', primary_card_id: 7, status: 'ended', service_date: '2000-01-01' },
  ]
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(reader.cardIds()).toEqual([1, 2, 3, 4, 5])
  state.rows.service_sessions = []
  expect(await reader.unchangedScope()).toBeNull()
  reader.refresh()
  await reader.read()
  expect(reader.cardIds()).toEqual([])
})

test('retention off preserves active primary-card discovery only', async () => {
  vi.stubEnv('VITE_PERSONAL_MAP_RETENTION_ENABLED', 'false')
  state.rows.service_sessions = [
    { user_name: 'me', primary_card_id: 1, assigned_card_id: 2, status: 'active', ended_at: null },
    { user_name: 'me', primary_card_id: 3, status: 'ended', service_date: '2099-01-01' },
  ]
  await createRecipientStoreReader('me').read()
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([1])
})

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', 'false')
  vi.clearAllMocks(); state.token = 'session'; state.rows = {}
  state.previewOptions = []
  state.assignments.mockResolvedValue([])
  state.rpc.mockResolvedValue({ data: [], error: null })
  state.prefetch.mockImplementation((ids: number[]) => ({ details: Promise.resolve({ buildings: ids.map((card_id) => ({ card_id })), boundaries: [], histories: [], baseline: null }) }))
})

test('metadata discovery never starts place details; assignment map retains all own shared cards only', async () => {
  const events = [{ id: 51, cardAssignments: [
    { userName: 'me', assignedCardIds: [1, 2] }, { userName: 'teammate', assignedCardIds: [1, 2] },
    { userName: 'other-team', assignedCardIds: [3] },
  ] }, { id: 52, cardAssignments: [{ userName: 'me', assignedCardIds: [4] }] }] as CalendarEvent[]
  const original = JSON.stringify(events)
  state.assignments.mockResolvedValue(events)
  state.rows.card_assignments = [{ card_id: 5, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  await reader.discover(events)
  expect(state.prefetch).not.toHaveBeenCalled()
  expect(reader.cardIds()).toEqual([1, 2, 4, 5])
  reader.setDetailTarget('event:51:')
  reader.refresh(events)
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([1, 2])
  expect(reader.allowsCard(3)).toBe(false)
  expect(reader.allowsCard(4)).toBe(false)
  expect(reader.cardIds()).toEqual([1, 2, 4, 5])
  expect(JSON.stringify(events)).toBe(original)
  expect(await reader.unchangedScope(events)).toEqual([1, 2])
  reader.setDetailTarget('event:51:3')
  reader.refresh(events)
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([])
})

test('a cancellation or replacement cannot reuse the old map; other teams stay in calendar', async () => {
  const reader = createRecipientStoreReader('me')
  reader.setDetailTarget('event:51:')
  const before = [{ id: 51, cardAssignments: [{ userName: 'me', assignedCardIds: [1] }, { userName: 'other', assignedCardIds: [2] }] }] as CalendarEvent[]
  reader.refresh(before)
  await reader.read()
  for (const ids of [[3], []]) {
    const after = [{ ...before[0], cardAssignments: [{ userName: 'me', assignedCardIds: ids }, before[0].cardAssignments[1]] }] as CalendarEvent[]
    expect(await reader.unchangedScope(after)).toBeNull()
    reader.refresh(after)
    await reader.read()
    expect(state.prefetch).toHaveBeenLastCalledWith(ids)
    expect(reader.allowsCard(1)).toBe(false)
    expect(after[0].cardAssignments[1].assignedCardIds).toEqual([2])
  }
})

test.each(['2026-11-20T00:00:00.000Z', null])('explicit opt-in passes baseline %s only to its own snapshot with demo off', async (baseline) => {
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', 'true')
  state.rows.card_assignments = [{ card_id: 1, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  reader.refresh(undefined, baseline)
  const first = reader.read()
  expect(reader.read()).toBe(first)
  await first
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([1], { baseline })
  state.rows.card_assignments = [{ card_id: 2, user_name: 'me' }]
  reader.refresh()
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([2])
  expect(reader.cardIds()).toEqual([2])
  reader.dispose()
  reader.resume()
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([2])
})

test.each(['false', undefined])('without opt-in (%s), ignores supplied baseline even in demo mode', async (flag) => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', flag)
  state.rows.card_assignments = [{ card_id: 1, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  reader.refresh(undefined, '2026-11-20T00:00:00.000Z')
  await reader.read()
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([1])
})

test.each(['refresh', 'resume', 'identity'])('late discovery cannot start details with a stale baseline after %s', async (action) => {
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', 'true')
  let release!: (value: CalendarEvent[]) => void
  state.assignments.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const reader = createRecipientStoreReader('me')
  reader.refresh(undefined, '2026-11-19T00:00:00.000Z')
  const oldRead = reader.read()
  const rejected = expect(oldRead).rejects.toThrow(action === 'identity' ? 'session changed' : 'scope changed')
  if (action === 'refresh') reader.refresh()
  else if (action === 'resume') { reader.dispose(); reader.resume() }
  else state.token = 'other-session'
  release([{ cardAssignments: [{ userName: 'me', assignedCardIds: [99] }] }] as CalendarEvent[])
  await rejected
  expect(state.prefetch).not.toHaveBeenCalled()
  expect(reader.scoped).toBe(false)
  if (action !== 'identity') {
    state.rows.card_assignments = [{ card_id: 2, user_name: 'me' }]
    await reader.read()
    expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([2])
    expect(reader.cardIds()).toEqual([2])
  }
})

test('late details cannot overwrite a refreshed scope', async () => {
  let release!: (value: { buildings: []; histories: []; boundaries: []; baseline: null }) => void
  state.prefetch.mockImplementationOnce(() => ({ details: new Promise(resolve => { release = resolve }) }))
  state.rows.card_assignments = [{ card_id: 1, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  const oldRead = reader.read()
  const rejected = expect(oldRead).rejects.toThrow('scope changed')
  await vi.waitFor(() => expect(state.prefetch).toHaveBeenCalledTimes(1))
  reader.refresh()
  state.rows.card_assignments = [{ card_id: 2, user_name: 'me' }]
  await reader.read()
  release({ buildings: [], histories: [], boundaries: [], baseline: null })
  await rejected
  expect(reader.cardIds()).toEqual([2])
})

test('demo lazy catalog excludes global restaurant cards but preserves personal restaurant assignments', async () => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  state.rows = {
    buildings: [{ id: 50, card_id: 5, is_restaurant: true }, { id: 60, card_id: 6 }, { id: 70, card_id: 7 }],
    units: [{ building_id: 60, is_restaurant: true }],
    event_restaurant_assignments: [{ building_id: 70, user_name: 'me' }, { building_id: 50, user_name: 'other' }],
    card_assignments: [{ card_id: 1, user_name: 'me' }],
  }
  await createRecipientStoreReader('me').read()
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([1, 7])
})

test('only the real demo volunteer workflow opts in; general maps and administrators stay full', () => {
  expect(recipientStoreEnabled('user', '/territory', '', 'true')).toBe(true)
  expect(recipientStoreEnabled('user', '/map', '?assignmentMap=51', 'true')).toBe(true)
  expect(recipientStoreEnabled('user', '/map', '?scope=regularVisits', 'true')).toBe(false)
  expect(recipientStoreEnabled('admin', '/territory', '', 'true')).toBe(false)
  expect(recipientStoreEnabled('user', '/territory', '', 'false')).toBe(false)
})

test('production explicitly opts in while a false flag overrides demo and roles stay restricted', () => {
  expect(recipientStoreEnabled('user', '/territory', '', undefined, 'true')).toBe(true)
  expect(recipientStoreEnabled('user', '/map', '?assignmentMap=51', 'false', 'true')).toBe(true)
  expect(recipientStoreEnabled('admin', '/territory', '', undefined, 'true')).toBe(false)
  expect(recipientStoreEnabled('user', '/map', '?scope=regularVisits', undefined, 'true')).toBe(false)
  expect(recipientStoreEnabled('user', '/territory', '', 'true', 'false')).toBe(false)
})

test.each(['/territory/regular/7', '/territory/regular/7/'])('demo return detail %s retains the user store only', path => {
  expect(['/territory', path, '/territory'].map(route => recipientStoreEnabled('user', route, '', 'true'))).toEqual([true, true, true])
  for (const role of ['leader', 'admin', 'developer']) expect(recipientStoreEnabled(role, path, '', 'true')).toBe(false)
  expect(recipientStoreEnabled('user', path, '', undefined, 'true')).toBe(false)
  expect(recipientStoreEnabled('user', path, '', 'true', 'false')).toBe(false)
})

test.each([
  { demo: 'false', flag: 'true', retained: true },
  { demo: 'true', flag: 'false', retained: false },
  { demo: 'true', flag: undefined, retained: true },
  { demo: 'false', flag: undefined, retained: false },
])('return detail store gate demo=$demo flag=$flag', ({ demo, flag, retained }) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_RETURN_DETAIL_RETENTION_ENABLED', flag)
  expect(returnDetailRetentionEnabled()).toBe(retained)
  expect(recipientStoreEnabled('user', '/territory/regular/7', '', demo, 'true')).toBe(retained)
  expect(recipientStoreEnabled('user', '/territory', '', demo, 'true')).toBe(true)
  expect(recipientStoreEnabled('user', '/territory/regular/7', '', demo, 'false')).toBe(false)
  for (const role of ['leader', 'admin', 'developer']) {
    expect(recipientStoreEnabled(role, '/territory/regular/7', '', demo, 'true')).toBe(false)
  }
  for (const path of ['/territory/regular/0', '/territory/regular/bad', '/territory/regular/7/edit', '/map']) {
    expect(recipientStoreEnabled('user', path, '', demo, 'true')).toBe(false)
  }
})

test.each(['/territory/regular/0', '/territory/regular/-1', '/territory/regular/nope', '/territory/regular/7/edit', '/territory/regular/9007199254740992'])('invalid or unsupported detail %s stays full', path => {
  expect(recipientStoreEnabled('user', path, '', 'true')).toBe(false)
})

test.each([
  '/settings', '/profile', '/privacy', '/notification-settings',
  '/location-permission-settings', '/settings/profile',
  '/settings/notification', '/settings/location-permission',
])('personal page %s retains the volunteer store mode without widening role access', (path) => {
  for (const [demo, enabled] of [['true', undefined], [undefined, 'true']]) {
    const mode = (pathname: string) => recipientStoreEnabled('user', pathname, '', demo, enabled)
    expect([mode('/territory'), mode(path), mode('/territory')]).toEqual([true, true, true])
    for (const role of ['admin', 'developer', 'conductor']) {
      expect(recipientStoreEnabled(role, path, '', demo, enabled)).toBe(false)
    }
  }
  expect(recipientStoreEnabled('user', path, '', 'true', 'false')).toBe(false)
})

test.each([
  '/service-logs', '/regular-visits', '/settings/service-logs',
  '/settings/regular-visits', '/settings/data-management',
  '/settings/meeting-notes', '/settings/territory-regions', '/settings/unknown',
])('data-dependent or unknown page %s still requires the full store', (path) => {
  expect(recipientStoreEnabled('user', path, '', 'true', 'true')).toBe(false)
})

test('includes multi-card assignments, active sessions and restaurant links without loading unrelated cards', async () => {
  state.assignments.mockResolvedValue([{ cardAssignments: [{ userName: 'me', assignedCardIds: [1, 2] }] }])
  state.rows = {
    card_assignments: [{ card_id: 3, user_name: 'me' }, { card_id: 99, user_name: 'other' }],
    service_sessions: [{ primary_card_id: 4, user_name: 'me', status: 'active' }],
    buildings: [{ id: 50, card_id: 5, is_restaurant: true }, { id: 60, card_id: 6 }, { id: 70, card_id: 7 }],
    units: [{ building_id: 60, is_restaurant: true }],
    event_restaurant_assignments: [{ building_id: 70, user_name: 'me' }],
  }
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith([1, 2, 3, 4, 5, 6, 7])
  expect(reader.allowsCard(99)).toBe(false)
  expect(() => reader.validateCards([1, 2, 3, 4, 5, 6, 7])).not.toThrow()
  expect(() => reader.validateCards([1, 2, 3, 4, 5, 6])).toThrow('unavailable')
  await reader.read()
  expect(state.prefetch).toHaveBeenCalledTimes(1)
})

test('unassignment refresh removes old scope, including the last card', async () => {
  state.rows.card_assignments = [{ card_id: 1, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(await reader.unchangedScope()).toEqual([1])
  expect(state.prefetch).toHaveBeenCalledTimes(1)
  state.rows.card_assignments = []
  expect(await reader.unchangedScope()).toBeNull()
  reader.refresh()
  expect((await reader.read())?.buildings).toEqual([])
  expect(reader.allowsCard(1)).toBe(false)
  expect(reader.scoped).toBe(true)
})

test.each([
  ['false', 'false'], ['false', undefined], ['true', 'false'], ['true', undefined],
])('discovery opt-out uses legacy assignments for initial, navigation and refresh reads (demo=%s, flag=%s)', async (demo, flag) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', flag)
  state.assignments.mockResolvedValue([{ cardAssignments: [{ userName: 'me', assignedCardIds: [1] }] }])
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(state.assignments).toHaveBeenCalledExactlyOnceWith()
  expect(state.scopeIds).not.toHaveBeenCalled()
  expect(reader.cardIds()).toEqual([1])

  expect(await reader.unchangedScope(undefined, [17])).toEqual([1])
  expect(state.assignments).toHaveBeenCalledTimes(2)
  expect(state.scopeIds).not.toHaveBeenCalled()

  state.assignments.mockResolvedValue([{ cardAssignments: [{ userName: 'me', assignedCardIds: [2] }] }])
  reader.refresh()
  await reader.read()
  expect(state.assignments).toHaveBeenCalledTimes(3)
  expect(state.scopeIds).not.toHaveBeenCalled()
  expect(reader.cardIds()).toEqual([2])
  expect(state.prefetch).toHaveBeenLastCalledWith([2])
})

test('ID-only navigation discovery uses fresh window hints but does not retain them after refresh', async () => {
  vi.stubEnv('VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED', 'true')
  state.assignments.mockResolvedValue([{ cardAssignments: [{ userName: 'me', assignedCardIds: [1] }] }])
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(state.scopeIds).toHaveBeenLastCalledWith(undefined)
  expect(await reader.unchangedScope(undefined, [17])).toEqual([1])
  expect(state.scopeIds).toHaveBeenLastCalledWith([17])
  state.assignments.mockResolvedValue([])
  reader.refresh()
  await reader.read()
  expect(state.scopeIds).toHaveBeenLastCalledWith(undefined)
  expect(reader.cardIds()).toEqual([])
})

test('fresh calendar sharing skips personal queries, filters the recipient, and never reuses stale scope', async () => {
  const calendar = [{ cardAssignments: [{ userName: 'me', assignedCardIds: [1, 2] }, { userName: 'other', assignedCardIds: [99] }] }] as CalendarEvent[]
  const reader = createRecipientStoreReader('me')
  reader.refresh(calendar)
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([1, 2])
  expect(await reader.unchangedScope(calendar)).toEqual([1, 2])
  expect(await reader.unchangedScope([])).toBeNull()
  expect(state.assignments).not.toHaveBeenCalled()
  reader.refresh([])
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([])
  state.assignments.mockResolvedValue([{ cardAssignments: [{ userName: 'me', assignedCardIds: [3] }] }])
  reader.refresh()
  await reader.read()
  expect(state.assignments).toHaveBeenCalledTimes(1)
  expect(state.prefetch).toHaveBeenLastCalledWith([3])
})

test('new assignments and return-visit scope changes force a fresh snapshot', async () => {
  state.rows.card_assignments = [{ card_id: 1, user_name: 'me' }]
  const reader = createRecipientStoreReader('me')
  await reader.read()
  state.rpc.mockResolvedValue({ data: [2], error: null })
  expect(await reader.unchangedScope()).toBeNull()
  reader.refresh()
  await reader.read()
  expect(state.prefetch).toHaveBeenLastCalledWith([1, 2])
})

test('return-visit cards join the scoped read without forcing a full store', async () => {
  state.rpc.mockResolvedValue({ data: [3, 4], error: null })
  const reader = createRecipientStoreReader('me')
  await reader.read()
  expect(state.rpc).toHaveBeenCalledWith('get_recipient_return_visit_card_ids', { p_token: 'session' })
  expect(state.prefetch).toHaveBeenCalledWith([3, 4])
  expect(reader.scoped).toBe(true)
  expect(reader.allowsCard(99)).toBe(false)
})

test.each([{ data: null, error: new Error('RPC unavailable') }, { data: [0], error: null }])('a failed resolver never silently excludes return visits or expands to all buildings', async (response) => {
  state.rpc.mockResolvedValue(response)
  const reader = createRecipientStoreReader('me')
  await expect(reader.read()).rejects.toThrow()
  expect(state.prefetch).not.toHaveBeenCalled()
})

test('session changes reject reads and StrictMode can resume the same account', async () => {
  const reader = createRecipientStoreReader('me')
  reader.dispose()
  await expect(reader.read()).rejects.toThrow('session changed')
  reader.resume()
  expect(state.previewOptions).toEqual([
    { includeHistories: false, includeSummaries: false }, { includeHistories: false, includeSummaries: false },
  ])
  await reader.read()
  state.token = 'another-account'
  expect(() => reader.refresh()).toThrow('session changed')
})
