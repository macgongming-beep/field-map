import { afterEach, expect, test, vi } from 'vitest'
import { settingsOnlyRead } from './settingsReadDemand'

afterEach(() => vi.unstubAllEnvs())
test.each([undefined, 'false', 'true'])('settings reads are explicit opt-in (%s)', flag => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', flag)
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  expect(settingsOnlyRead({ pathname: '/settings', search: '' })).toBe(flag === 'true')
})
test.each(['/settings', '/profile', '/privacy', '/notification-settings', '/location-permission-settings', '/settings/profile', '/settings/notification', '/settings/location-permission'])('personal route %s needs no shared business data', pathname => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', 'true')
  expect(settingsOnlyRead({ pathname, search: '' })).toBe(true)
  expect(settingsOnlyRead({ pathname, search: '?openEvent=1' })).toBe(false)
  expect(settingsOnlyRead({ pathname, search: '?openChat=1' })).toBe(false)
})
test.each(['/', '/calendar', '/territory', '/zone', '/settings/users', '/settings/data', '/settings/unknown'])('other route %s keeps its full data contract', pathname => {
  vi.stubEnv('VITE_SETTINGS_READ_DEMAND_ENABLED', 'true')
  expect(settingsOnlyRead({ pathname, search: '' })).toBe(false)
  expect(settingsOnlyRead()).toBe(false)
})
