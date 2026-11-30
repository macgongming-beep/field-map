import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useCalendarRealtime } from './useCalendarRealtime'

const state = vi.hoisted(() => ({ callbacks: new Map<string, (payload?: unknown) => void>(), remove: vi.fn(), recovery: () => {}, status: (_status: string) => {} }))
vi.mock('../lib/realtimeRecovery', () => ({ subscribeWithRecovery: (_channel: unknown, recover: () => void) => { state.recovery = recover } }))
vi.mock('../lib/supabase', () => ({ supabase: {
  channel: () => {
    const channel = {
      on: (kind: string, filter: { table: string }, callback: () => void) => {
        state.callbacks.set(kind === 'system' ? 'system' : filter.table, callback)
        return channel
      },
      subscribe: (callback: (status: string) => void) => { state.status = callback; return channel },
    }
    return channel
  },
  removeChannel: state.remove,
} }))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); state.callbacks.clear(); vi.clearAllMocks() })
beforeEach(() => vi.stubEnv('VITE_CALENDAR_INITIAL_RECOVERY_ENABLED', 'false'))

test.each([
  ['true', undefined, true], ['false', undefined, false],
  ['true', 'false', false], ['false', 'true', true], ['false', 'false', false],
] as const)('connection recovery gate demo=%s flag=%s', (demo, flag, enabled) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_CALENDAR_INITIAL_RECOVERY_ENABLED', flag)
  vi.useFakeTimers()
  const changed = vi.fn()
  renderHook(() => useCalendarRealtime(changed))
  expect(state.callbacks.has('system')).toBe(enabled)
  act(() => {
    state.status('SUBSCRIBED')
    vi.advanceTimersByTime(2000)
  })
  expect(changed).not.toHaveBeenCalled()
  act(() => {
    state.callbacks.get('system')?.({ extension: 'postgres_changes', status: 'ok' })
    vi.advanceTimersByTime(2000)
  })
  expect(changed).toHaveBeenCalledTimes(enabled ? 1 : 0)
  if (enabled) expect(changed).toHaveBeenCalledWith(undefined, 'connection-ready')
})

test('ready connection batches assignment signals, ignores duplicates and catches up after reconnect', () => {
  vi.stubEnv('VITE_CALENDAR_INITIAL_RECOVERY_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_NAVIGATION_REUSE_ENABLED', 'true')
  vi.useFakeTimers()
  const changed = vi.fn(), participants = vi.fn(), invalidate = vi.fn()
  renderHook(() => useCalendarRealtime(changed, { onParticipants: participants, invalidate }))
  const system = state.callbacks.get('system')!
  act(() => {
    system({ extension: 'presence', status: 'ok' })
    system({ extension: 'postgres_changes', status: 'error' })
    vi.advanceTimersByTime(3000)
  })
  expect(changed).not.toHaveBeenCalled()
  act(() => {
    system({ extension: 'postgres_changes', status: 'ok' })
    system({ extension: 'postgres_changes', status: 'ok' })
    state.callbacks.get('event_participants')!({ new: { event_id: 7 } })
    state.callbacks.get('event_card_assignments')!()
    vi.advanceTimersByTime(2000)
  })
  expect(changed).toHaveBeenCalledExactlyOnceWith(undefined, 'connection-ready')
  expect(invalidate).toHaveBeenCalled()
  expect(participants).not.toHaveBeenCalled()
  act(() => {
    state.status('SUBSCRIBED')
    system({ extension: 'postgres_changes', status: 'ok' })
    vi.advanceTimersByTime(2000)
  })
  expect(changed).toHaveBeenCalledTimes(1)
  act(() => {
    state.status('CHANNEL_ERROR'); state.status('SUBSCRIBED')
    vi.advanceTimersByTime(2000)
  })
  expect(changed).toHaveBeenCalledTimes(1)
  act(() => { system({ extension: 'postgres_changes', status: 'ok' }); vi.advanceTimersByTime(2000) })
  expect(changed).toHaveBeenCalledTimes(2)
})

test.each([false, true])('late connection/pending recovery does not survive logout (pending=%s)', pending => {
  vi.stubEnv('VITE_CALENDAR_INITIAL_RECOVERY_ENABLED', 'true')
  vi.useFakeTimers()
  const old = vi.fn(), next = vi.fn()
  const { rerender } = renderHook(({ enabled, changed }) => useCalendarRealtime(changed, { enabled }), {
    initialProps: { enabled: true, changed: old },
  })
  const system = state.callbacks.get('system')!
  if (pending) act(() => system({ extension: 'postgres_changes', status: 'ok' }))
  rerender({ enabled: false, changed: next })
  act(() => { system({ extension: 'postgres_changes', status: 'ok' }); vi.advanceTimersByTime(5000) })
  expect(old).not.toHaveBeenCalled(); expect(next).not.toHaveBeenCalled()
  rerender({ enabled: true, changed: next })
  act(() => { state.callbacks.get('system')!({ extension: 'postgres_changes', status: 'ok' }); vi.advanceTimersByTime(2000) })
  expect(next).toHaveBeenCalledExactlyOnceWith(undefined, 'connection-ready')
})

test.each(['true','false'])('production group roster signal stays targeted with navigation reuse=%s', async flag => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_ASSIGNMENT_REVISION_ENABLED', 'true')
  vi.stubEnv('VITE_GROUP_SERVICE_ENABLED', 'true')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://itjlykpjmlcvanqpmkmc.supabase.co')
  vi.stubEnv('VITE_CALENDAR_NAVIGATION_REUSE_ENABLED', flag)
  vi.useFakeTimers()
  const onParticipants = vi.fn(), onChange = vi.fn(), changed = vi.fn()
  window.addEventListener('group-participants-changed', changed)
  try {
    renderHook(() => useCalendarRealtime(onChange, { onParticipants }))
    state.callbacks.get('group_participant_signals')!({ new: { event_id: 7, revision: 2 } })
    state.callbacks.get('group_participant_signals')!({ new: { event_id: 8, revision: 3 } })
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onParticipants).toHaveBeenCalledExactlyOnceWith([7, 8])
    expect(onChange).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalledOnce()
    expect(changed.mock.calls[0][0].detail).toEqual([7, 8])
  } finally { window.removeEventListener('group-participants-changed', changed) }
})

test('calendar update IDs are batched, but assignment changes and reconnect never prove metadata-only', async () => {
  vi.stubEnv('VITE_CALENDAR_METADATA_REFRESH_ENABLED', 'true')
  vi.stubEnv('VITE_CALENDAR_NAVIGATION_REUSE_ENABLED', 'true')
  vi.useFakeTimers()
  const onChange = vi.fn()
  renderHook(() => useCalendarRealtime(onChange))
  const update = (id: number) => state.callbacks.get('calendar_events')!({ eventType: 'UPDATE', new: { id } })
  update(7); update(7); update(8)
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(onChange).toHaveBeenLastCalledWith([7, 8])
  for (const table of ['event_card_assignments', 'event_card_assignment_cards', 'event_restaurant_assignments']) {
    update(7); state.callbacks.get(table)!(); update(8)
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  }
  for (const payload of [undefined, { eventType: 'DELETE', old: { id: 7 } }, { eventType: 'INSERT', new: { id: 7 } }, { eventType: 'UPDATE', new: { id: '7' } }]) {
    update(7); state.callbacks.get('calendar_events')!(payload)
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  }
  act(() => state.recovery())
  expect(onChange).toHaveBeenLastCalledWith()
  update(7)
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(onChange).toHaveBeenLastCalledWith([7])
})

test.each(['false', undefined])('metadata optimization is opt-in, independent of demo: %s', flag => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubEnv('VITE_CALENDAR_METADATA_REFRESH_ENABLED', flag)
  vi.useFakeTimers()
  const onChange = vi.fn()
  renderHook(() => useCalendarRealtime(onChange))
  state.callbacks.get('calendar_events')!({ eventType: 'UPDATE', new: { id: 7 } })
  act(() => vi.advanceTimersByTime(2000))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
})

test.each([true, false])('restaurant assignment invalidation follows navigation reuse flag=%s', async enabled => {
  vi.stubEnv('VITE_CALENDAR_NAVIGATION_REUSE_ENABLED', String(enabled))
  vi.useFakeTimers()
  const onChange = vi.fn(), onParticipants = vi.fn(), invalidate = vi.fn()
  const { unmount } = renderHook(() => useCalendarRealtime(onChange, { onParticipants, invalidate }))
  expect(state.callbacks.has('event_restaurant_assignments')).toBe(enabled)
  expect(state.callbacks.has('event_participants')).toBe(enabled)
  expect(state.callbacks.has('calendar_events')).toBe(true)
  if (enabled) {
    state.callbacks.get('event_participants')!({ new: { event_id: 7 } })
    state.callbacks.get('event_participants')!({ old: { event_id: 8 }, new: { event_id: 9 } })
    expect(invalidate).toHaveBeenCalledTimes(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onChange).not.toHaveBeenCalled()
    expect(onParticipants).toHaveBeenCalledExactlyOnceWith([7, 9, 8])
    state.callbacks.get('event_participants')!({ old: { id: 1 } })
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onParticipants).toHaveBeenLastCalledWith(null)
    state.callbacks.get('event_restaurant_assignments')!()
    state.callbacks.get('event_participants')!({ new: { event_id: 7 } })
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(onParticipants).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenCalledTimes(1)
  }
  unmount()
  expect(state.remove).toHaveBeenCalledTimes(1)
})
