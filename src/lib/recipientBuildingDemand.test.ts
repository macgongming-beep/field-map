import { afterEach, expect, test, vi } from 'vitest'
import { recipientBuildingDemandEnabled, recipientBuildingScope } from './recipientBuildingDemand'
afterEach(() => vi.unstubAllEnvs())
test('explicit opt-in requires recipient role and both scoped readers', () => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  expect(recipientBuildingDemandEnabled('user', true)).toBe(false)
  vi.stubEnv('VITE_RECIPIENT_BUILDING_DEMAND_ENABLED', 'true')
  expect(recipientBuildingDemandEnabled('user', true)).toBe(true)
  for (const role of ['admin', 'leader', 'developer']) expect(recipientBuildingDemandEnabled(role, true)).toBe(false)
  expect(recipientBuildingDemandEnabled('user', false)).toBe(false)
  for (const dependency of ['VITE_RECIPIENT_CARD_SCOPE_ENABLED', 'VITE_SCOPED_VISIT_HISTORY_ENABLED']) {
    vi.stubEnv(dependency, 'false')
    expect(recipientBuildingDemandEnabled('user', true)).toBe(false)
    vi.stubEnv(dependency, 'true')
  }
  vi.stubEnv('VITE_RECIPIENT_BUILDING_DEMAND_ENABLED', 'false')
  expect(recipientBuildingDemandEnabled('user', true)).toBe(false)
})
test.each([false, true])('home and settings never demand details (desktop=%s)', desktop => {
  for (const path of ['/', '/home', '/settings', '/profile']) expect(recipientBuildingScope(path, '', desktop)).toBe('none')
})
test('only unambiguous map targets narrow the read', () => {
  expect(recipientBuildingScope('/map', '?assignmentMap=51', false)).toBe('event:51:')
  expect(recipientBuildingScope('/map', '?assignmentMap=51&assignmentCard=2', false)).toBe('event:51:2')
  expect(recipientBuildingScope('/map', '?cardId=2', false)).toBe('card:2')
  for (const query of ['?assignmentMap=0', '?assignmentMap=x', '?assignmentMap=51&assignmentMap=52', '?assignmentMap=51&return=3', '?assignmentMap=51&assignmentCard=0', '?cardId=2&scope=mine']) {
    expect(recipientBuildingScope('/map', query, false)).toBe('full')
  }
  expect(recipientBuildingScope('/calendar', '', false)).toBe('none')
  expect(recipientBuildingScope('/territory', '', false)).toBe('none')
  expect(recipientBuildingScope('/calendar', '?openEvent=51', false)).toBe('full')
})
