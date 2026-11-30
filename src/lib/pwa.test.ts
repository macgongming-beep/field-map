import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const callbacks = vi.hoisted(() => ({ value: null as unknown as {
  onRegistered: (registration: ServiceWorkerRegistration) => void
  onNeedRefresh: () => void
} }))
vi.mock('virtual:pwa-register', () => ({ registerSW: (value: typeof callbacks.value) => { callbacks.value = value } }))
let registration: EventTarget & { active: { state: string } | null; waiting: { state: string } | null; installing: (EventTarget & { state: string }) | null; update: ReturnType<typeof vi.fn> }
let focusHandlers: EventListener[] = []
let visibilityHandlers: EventListener[] = []
beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers()
  registration = Object.assign(new EventTarget(), { active: { state: 'activated' }, waiting: null, installing: null, update: vi.fn().mockResolvedValue(undefined) })
  focusHandlers = []; visibilityHandlers = []
  const win = window.addEventListener.bind(window), doc = document.addEventListener.bind(document)
  vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, options) => {
    if (type === 'focus') focusHandlers.push(fn as EventListener)
    win(type, fn, options)
  })
  vi.spyOn(document, 'addEventListener').mockImplementation((type, fn, options) => {
    if (type === 'visibilitychange') visibilityHandlers.push(fn as EventListener)
    doc(type, fn, options)
  })
})
afterEach(() => {
  for (const fn of focusHandlers) window.removeEventListener('focus', fn)
  for (const fn of visibilityHandlers) document.removeEventListener('visibilitychange', fn)
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks()
})
async function setup() {
  const api = await import('./pwa')
  callbacks.value.onRegistered(registration as unknown as ServiceWorkerRegistration)
  return api
}

test('registration discovers an already waiting update without a library notification', async () => {
  registration.waiting = { state: 'installed' }
  const api = await setup()
  expect(api.isUpdateAvailable()).toBe(true)
  expect(await api.checkForUpdate()).toBe(true)
  expect(registration.update).not.toHaveBeenCalled()
})

test('native install completion publishes the update without the library waiting event', async () => {
  const api = await setup(), notify = vi.fn()
  api.onUpdateAvailable(notify)
  const worker = Object.assign(new EventTarget(), { state: 'installing' })
  registration.installing = worker
  registration.dispatchEvent(new Event('updatefound'))
  worker.state = 'installed'; registration.waiting = worker; registration.installing = null
  worker.dispatchEvent(new Event('statechange'))
  await vi.runAllTicks()
  expect(api.isUpdateAvailable()).toBe(true)
  expect(notify).toHaveBeenCalledOnce()
  callbacks.value.onNeedRefresh()
  expect(notify).toHaveBeenCalledOnce()
})

test('foreground reconciles an existing waiting worker inside the network cooldown', async () => {
  const api = await setup()
  registration.waiting = { state: 'installed' }
  window.dispatchEvent(new Event('focus'))
  expect(api.isUpdateAvailable()).toBe(true)
  expect(registration.update).not.toHaveBeenCalled()
})

test('missing registration and failed checks never report no update', async () => {
  const api = await import('./pwa')
  await expect(api.checkForUpdate()).rejects.toThrow('not ready')
  callbacks.value.onRegistered(registration as unknown as ServiceWorkerRegistration)
  registration.update.mockRejectedValueOnce(new Error('offline'))
  await expect(api.checkForUpdate()).rejects.toThrow('offline')
  expect(api.isUpdateAvailable()).toBe(false)
})

test('a slow install is not reported as latest and can announce when it finishes later', async () => {
  const api = await setup()
  const worker = Object.assign(new EventTarget(), { state: 'installing' })
  registration.installing = worker; registration.dispatchEvent(new Event('updatefound'))
  const check = expect(api.checkForUpdate()).rejects.toThrow('not confirmed')
  await vi.advanceTimersByTimeAsync(5000); await check
  worker.state = 'installed'; registration.waiting = worker; registration.installing = null
  worker.dispatchEvent(new Event('statechange')); await vi.runAllTicks()
  expect(api.isUpdateAvailable()).toBe(true)
})

test('successful check without a replacement reports no update; first install is not an update', async () => {
  const api = await setup()
  expect(await api.checkForUpdate()).toBe(false)
  const worker = Object.assign(new EventTarget(), { state: 'installing' })
  registration.installing = worker; registration.dispatchEvent(new Event('updatefound'))
  worker.state = 'activated'; registration.installing = null
  worker.dispatchEvent(new Event('statechange')); await vi.runAllTicks()
  expect(api.isUpdateAvailable()).toBe(false)
})

test('a library notification without a waiting worker does not invent an update', async () => {
  const api = await setup()
  callbacks.value.onNeedRefresh()
  expect(api.isUpdateAvailable()).toBe(false)
  registration.waiting = { state: 'installed' }
  callbacks.value.onNeedRefresh()
  expect(api.isUpdateAvailable()).toBe(true)
})

test('first installation transient waiting state is not an upgrade from an existing worker', async () => {
  registration.active = null
  registration.waiting = { state: 'installed' }
  const api = await setup()
  callbacks.value.onNeedRefresh()
  expect(api.isUpdateAvailable()).toBe(false)
})
