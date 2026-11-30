import { afterEach, expect, test, vi } from 'vitest'
import { recipientNavigationReadyEnabled } from './recipientNavigationReadiness'

afterEach(() => vi.unstubAllEnvs())
test.each([
  ['false', undefined, 'true', false], ['false', 'true', 'true', true],
  ['true', undefined, 'true', true], ['true', 'false', 'true', false],
  ['false', 'true', 'false', false], ['true', 'true', 'false', false],
] as const)('navigation readiness demo=%s flag=%s startup=%s -> %s', (demo, flag, startup, expected) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_RECIPIENT_NAVIGATION_READY_ENABLED', flag)
  vi.stubEnv('VITE_ROUTE_STARTUP_READY_ENABLED', startup)
  expect(recipientNavigationReadyEnabled()).toBe(expected)
})
