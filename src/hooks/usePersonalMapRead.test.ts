import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { usePersonalMapRead } from './usePersonalMapRead'

afterEach(cleanup)
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('waits for initial snapshot; returning to the same history key checks again before rendering', async () => {
  const first = deferred(), second = deferred()
  const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const { result, rerender } = renderHook(({ key, ready }) => usePersonalMapRead(key, true, ready, read),
    { initialProps: { key: 'map' as string | undefined, ready: false } })
  expect(read).not.toHaveBeenCalled()
  expect(result.current.ready).toBe(false)
  rerender({ key: 'map', ready: true })
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => first.resolve())
  expect(result.current.ready).toBe(true)
  rerender({ key: undefined, ready: true })
  rerender({ key: 'map', ready: true })
  expect(result.current.ready).toBe(false)
  expect(read).toHaveBeenCalledTimes(2)
  await act(async () => second.resolve())
  expect(result.current.ready).toBe(true)
})

test('failed scope verification stays closed, retry waits and then opens', async () => {
  const retry = deferred()
  const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise)
  const { result } = renderHook(() => usePersonalMapRead('map', true, true, read))
  await waitFor(() => expect(result.current.error).toBe(true))
  expect(result.current.ready).toBe(false)
  act(() => result.current.retry())
  expect(result.current.error).toBe(false)
  expect(result.current.ready).toBe(false)
  await act(async () => retry.resolve())
  expect(result.current.ready).toBe(true)
})

test.each(['leave', 'logout', 'new-target'] as const)('late map verification cannot publish after %s', async action => {
  const old = deferred(), next = deferred()
  const read = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
  const { result, rerender } = renderHook(({ key, enabled }) => usePersonalMapRead(key, enabled, true, read),
    { initialProps: { key: 'first' as string | undefined, enabled: true } })
  rerender({ key: action === 'leave' ? undefined : action === 'new-target' ? 'second' : 'first', enabled: action !== 'logout' })
  await act(async () => old.resolve())
  expect(result.current.ready).toBe(action === 'leave')
  expect(result.current.error).toBe(false)
  expect(read).toHaveBeenCalledTimes(action === 'new-target' ? 2 : 1)
  if (action === 'new-target') {
    await act(async () => next.resolve())
    expect(result.current.ready).toBe(true)
  }
})
