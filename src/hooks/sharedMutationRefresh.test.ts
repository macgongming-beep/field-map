import { afterEach, expect, test, vi } from 'vitest'
import { createSharedMutationRefresh } from './sharedMutationRefresh'
import { SupersededReadError } from './supersededRead'

function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
afterEach(() => vi.useRealTimers())

test('a caller at the completion boundary starts a new read instead of joining a closed batch', async () => {
  const refresh = createSharedMutationRefresh(), old = deferred()
  const read = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(undefined)
  const first = refresh('cards', read, () => true, vi.fn())
  await Promise.resolve()
  old.resolve()
  await Promise.resolve()
  const second = refresh('cards', read, () => true, vi.fn())
  await Promise.all([first, second])
  expect(read).toHaveBeenCalledTimes(2)
})

test('overlapping callers share a batch but must wait for a read started after both writes', async () => {
  const refresh = createSharedMutationRefresh(), old = deferred(), latest = deferred()
  const read = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
  const invalidate = vi.fn()
  const first = refresh('cards', read, () => true, invalidate)
  await Promise.resolve()
  const second = refresh('cards', read, () => true, invalidate)
  expect(second).toBe(first)
  let finished = false
  void first.then(() => { finished = true })
  old.resolve()
  await Promise.resolve(); await Promise.resolve()
  expect(read).toHaveBeenCalledTimes(2)
  expect(finished).toBe(false)
  latest.resolve(); await second
  expect(invalidate).toHaveBeenCalledTimes(2)
})

test('real failures are not retried or turned into successful saves; the next batch can run', async () => {
  const refresh = createSharedMutationRefresh(), failure = Error('offline')
  const read = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
  await expect(refresh('resources', read, () => true, vi.fn())).rejects.toBe(failure)
  expect(read).toHaveBeenCalledTimes(1)
  await refresh('resources', read, () => true, vi.fn())
  expect(read).toHaveBeenCalledTimes(2)
})

test('external supersession is bounded to three attempts', async () => {
  const read = vi.fn().mockRejectedValue(new SupersededReadError('replaced'))
  await expect(createSharedMutationRefresh()('resources', read, () => true, vi.fn())).rejects.toThrow('interrupted repeatedly')
  expect(read).toHaveBeenCalledTimes(3)
})

test('disposing during a read stops the next attempt', async () => {
  const old = deferred(), read = vi.fn(() => old.promise)
  let current = true
  const work = createSharedMutationRefresh()('cards', read, () => current, vi.fn())
  const rejected = expect(work).rejects.toBeInstanceOf(SupersededReadError)
  await Promise.resolve()
  current = false
  old.reject(new SupersededReadError('disposed'))
  await rejected
  expect(read).toHaveBeenCalledTimes(1)
})

test('the combined deadline includes waits; late cancellation cannot restart the expired batch', async () => {
  vi.useFakeTimers()
  const old = deferred(), read = vi.fn(() => old.promise)
  const work = createSharedMutationRefresh()('cards', read, () => true, vi.fn())
  const rejected = expect(work).rejects.toThrow('timed out')
  await vi.advanceTimersByTimeAsync(45_000)
  await rejected
  old.reject(new SupersededReadError('late'))
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenCalledTimes(1)
})
