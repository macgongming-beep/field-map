import { afterEach, expect, test, vi } from 'vitest'
import { routeStartupReadyEnabled } from './routeStartupReadiness'

afterEach(() => vi.unstubAllEnvs())
test.each([
  ['false', undefined, false], ['false', 'true', true], ['false', 'false', false],
  ['true', undefined, true], ['true', 'false', false], ['true', 'true', true],
] as const)('route startup demo=%s flag=%s -> %s', (demo, flag, expected) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_ROUTE_STARTUP_READY_ENABLED', flag)
  expect(routeStartupReadyEnabled()).toBe(expected)
})
