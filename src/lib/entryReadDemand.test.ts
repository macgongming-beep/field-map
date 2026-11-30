import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { entryReadPlan } from './entryReadDemand'

afterEach(() => vi.unstubAllEnvs())
beforeEach(() => {
  vi.stubEnv('VITE_SHARED_READ_FRESHNESS_ENABLED', 'true')
  vi.stubEnv('VITE_SHARED_READ_FAILURE_GUARD_ENABLED', 'true')
})
test.each([undefined, 'false', 'true'])('entry reads are explicitly enabled (%s)', flag => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', flag)
  expect(entryReadPlan({ pathname: '/calendar', search: '', desktop: false }, false)).toBe(flag === 'true' ? 'calendar' : null)
})
test.each(['VITE_SHARED_READ_FRESHNESS_ENABLED', 'VITE_SHARED_READ_FAILURE_GUARD_ENABLED'])('requires %s even in demo', dependency => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubEnv(dependency, 'false')
  expect(entryReadPlan({ pathname: '/calendar', search: '', desktop: false }, true)).toBeNull()
})
test('desktop details, deep links and unknown routes keep full startup', () => {
  vi.stubEnv('VITE_ENTRY_READ_DEMAND_ENABLED', 'true')
  expect(entryReadPlan({ pathname: '/calendar', search: '', desktop: true }, true)).toBeNull()
  expect(entryReadPlan({ pathname: '/calendar', search: '?openEvent=1', desktop: false }, true)).toBeNull()
  expect(entryReadPlan({ pathname: '/zone', search: '', desktop: false }, true)).toBeNull()
  expect(entryReadPlan(undefined, true)).toBeNull()
  expect(entryReadPlan({ pathname: '/territory', search: '', desktop: true }, false)).toBeNull()
  expect(entryReadPlan({ pathname: '/territory', search: '', desktop: true }, true)).toBe('service')
})
