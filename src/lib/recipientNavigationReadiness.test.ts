import { afterEach, expect, test, vi } from 'vitest'
import { recipientNavigationReadyEnabled, recipientSettingsReadyEnabled } from './recipientNavigationReadiness'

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

test.each([
  ['false', undefined, 'true', 'true', false],
  ['true', undefined, 'true', 'true', false],
  ['true', 'false', 'true', 'true', false],
  ['false', 'true', 'true', 'true', true],
  ['true', 'true', 'false', 'true', false],
  ['true', 'true', 'true', 'false', false],
] as const)('settings readiness demo=%s flag=%s navigation=%s startup=%s -> %s', (demo, flag, navigation, startup, expected) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_RECIPIENT_SETTINGS_READY_ENABLED', flag)
  vi.stubEnv('VITE_RECIPIENT_NAVIGATION_READY_ENABLED', navigation)
  vi.stubEnv('VITE_ROUTE_STARTUP_READY_ENABLED', startup)
  expect(recipientSettingsReadyEnabled()).toBe(expected)
})
