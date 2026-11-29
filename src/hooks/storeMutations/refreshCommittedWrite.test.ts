import { afterEach, expect, test, vi } from 'vitest'
import { createCommittedWriteRefresh } from './refreshCommittedWrite'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../../lib/toast', () => ({ showToast: toast }))
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.useRealTimers(); localStorage.clear() })

test('committed read failure returns completion and offers a read-only, single-flight retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let resolve!: () => void
  const read = vi.fn().mockRejectedValueOnce(Error('503')).mockImplementationOnce(() => new Promise<void>(yes => { resolve = yes }))
  await expect(createCommittedWriteRefresh(read)('Saved')).resolves.toBeUndefined()
  expect(toast).not.toHaveBeenCalledWith('Saved')
  const retry = toast.mock.calls[0][2].onClick
  retry(); retry()
  expect(read).toHaveBeenCalledTimes(2)
  resolve()
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('자료를 새로 불러왔습니다'))
})

test('failed manual retry remains actionable without automatic request loops', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const read = vi.fn().mockRejectedValue(Error('503'))
  await createCommittedWriteRefresh(read)()
  toast.mock.calls[0][2].onClick()
  await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(2))
  expect(read).toHaveBeenCalledTimes(2)
  expect(toast.mock.calls[1][2].onClick).toBeTypeOf('function')
})

test.each(['before-refresh', 'before-retry', 'during-refresh'])('no old-session read or toast after account change %s', async stage => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.setItem('auth_token', 'A')
  let reject!: (error: Error) => void
  const read = vi.fn().mockImplementation(() => new Promise<void>((_, no) => { reject = no }))
  const refresh = createCommittedWriteRefresh(read)
  if (stage === 'before-refresh') {
    localStorage.setItem('auth_token', 'B')
    await refresh()
    expect(read).not.toHaveBeenCalled()
  } else if (stage === 'before-retry') {
    read.mockRejectedValueOnce(Error('503'))
    await refresh()
    localStorage.removeItem('auth_token')
    toast.mock.calls[0][2].onClick()
    expect(read).toHaveBeenCalledTimes(1)
  } else {
    const pending = refresh()
    localStorage.setItem('auth_token', 'B')
    reject(Error('503'))
    await pending
    expect(toast).not.toHaveBeenCalled()
  }
})

test('a stalled read releases completion after the deadline, without repeating the write', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const read = vi.fn(() => new Promise<void>(() => {}))
  const pending = createCommittedWriteRefresh(read)()
  await vi.advanceTimersByTimeAsync(45_001)
  await expect(pending).resolves.toBeUndefined()
  expect(read).toHaveBeenCalledTimes(1)
  expect(toast).toHaveBeenCalledWith(expect.any(String), 'error', expect.any(Object))
})

test('blocked device storage does not crash rendering or start an unowned retry', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked') })
  const read = vi.fn()
  await expect(createCommittedWriteRefresh(read)()).resolves.toBeUndefined()
  expect(read).not.toHaveBeenCalled()
})
