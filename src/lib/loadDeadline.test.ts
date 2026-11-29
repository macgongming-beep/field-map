import { afterEach, expect, test, vi } from 'vitest'
import { LoadDeadlineError, withLoadDeadline } from './loadDeadline'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

test('a timeout identifies the read and page state without changing the 45 second limit', async () => {
  vi.useFakeTimers()
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const pending = withLoadDeadline(new Promise(() => {}), undefined, 'calendar-window').catch(error => error)
  let done = false
  void pending.then(() => { done = true })
  await vi.advanceTimersByTimeAsync(44_999)
  expect(done).toBe(false)
  visible.mockReturnValue('hidden'); online.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(await pending).toBeInstanceOf(LoadDeadlineError)
  expect((await pending).diagnostics).toEqual({ operation: 'calendar-window', timeoutMs: 45_000, elapsedMs: 45_000,
    started: { visibility: 'visible', online: true }, ended: { visibility: 'hidden', online: false } })
})

test('success and real failures both remove the timer and retain their original result', async () => {
  vi.useFakeTimers()
  await expect(withLoadDeadline(Promise.resolve(7))).resolves.toBe(7)
  const failure = new Error('network')
  await expect(withLoadDeadline(Promise.reject(failure))).rejects.toBe(failure)
  expect(vi.getTimerCount()).toBe(0)
})
