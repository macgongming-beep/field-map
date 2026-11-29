import { afterEach, expect, test, vi } from 'vitest'
import { retryVisitRecovery } from './retryVisitRecovery'
import { SupersededReadError } from './supersededRead'
import { LoadDeadlineError } from '../lib/loadDeadline'

afterEach(() => vi.useRealTimers())

test('waits for a fresh read after an obsolete read, without treating cancellation as success', async () => {
  let finish!: () => void
  const read = vi.fn().mockRejectedValueOnce(new SupersededReadError('old'))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  let completed = false
  const pending = retryVisitRecovery(read, () => true).then(() => { completed = true })
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(completed).toBe(false)
  finish()
  await pending
  expect(completed).toBe(true)
})

test('repeated interruption is a real failure after three reads, not an ignored cancellation', async () => {
  const cause = new SupersededReadError('old')
  const read = vi.fn().mockRejectedValue(cause)
  const error = await retryVisitRecovery(read, () => true).catch(error => error)
  expect(read).toHaveBeenCalledTimes(3)
  expect(error).not.toBeInstanceOf(SupersededReadError)
  expect(error).toMatchObject({ message: 'Visit recovery interrupted repeatedly', cause })
})

test('real network failures are not retried or hidden', async () => {
  const error = new Error('offline'), read = vi.fn().mockRejectedValue(error)
  await expect(retryVisitRecovery(read, () => true)).rejects.toBe(error)
  expect(read).toHaveBeenCalledOnce()
})

test('does not start a retry after disposal/account change', async () => {
  let active = true
  const read = vi.fn(async () => { active = false; throw new SupersededReadError('old') })
  await expect(retryVisitRecovery(read, () => active)).rejects.toThrow('Visit recovery disposed')
  expect(read).toHaveBeenCalledOnce()
})

test('one 45 second deadline covers all attempts; a late failure cannot start another read', async () => {
  vi.useFakeTimers()
  let reject!: (error: Error) => void
  const read = vi.fn().mockRejectedValueOnce(new SupersededReadError('old'))
    .mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail }))
  const pending = retryVisitRecovery(read, () => true).catch(error => error)
  await vi.advanceTimersByTimeAsync(44_999)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(await pending).toBeInstanceOf(LoadDeadlineError)
  reject(new SupersededReadError('late'))
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(2)
})

test('a retry starting after thirty seconds has only fifteen seconds left', async () => {
  vi.useFakeTimers()
  let supersede!: (error: Error) => void
  const read = vi.fn().mockImplementationOnce(() => new Promise<void>((_, reject) => { supersede = reject }))
    .mockImplementationOnce(() => new Promise<void>(() => {}))
  let completed = false
  const pending = retryVisitRecovery(read, () => true).catch(error => error)
  void pending.then(() => { completed = true })
  await vi.advanceTimersByTimeAsync(30_000)
  supersede(new SupersededReadError('old'))
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(14_999)
  expect(completed).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(completed).toBe(true)
  expect(await pending).toBeInstanceOf(LoadDeadlineError)
})
