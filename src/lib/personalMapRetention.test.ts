import { afterEach, expect, test, vi } from 'vitest'
import { personalMapRetentionEnabled, personalMapTarget } from './personalMapRetention'
import { recipientStoreEnabled } from './recipientStore'

afterEach(() => vi.unstubAllEnvs())

test.each([
  ['false', undefined, false], ['true', undefined, true],
  ['false', 'true', true], ['true', 'false', false],
] as const)('personal map switch demo=%s flag=%s', (demo, flag, expected) => {
  vi.stubEnv('VITE_DEMO_MODE', demo)
  vi.stubEnv('VITE_PERSONAL_MAP_RETENTION_ENABLED', flag)
  expect(personalMapRetentionEnabled()).toBe(expected)
  for (const search of ['?cardId=12', '?informalId=13']) {
    expect(recipientStoreEnabled('user', '/map', search, demo, 'true')).toBe(expected)
    expect(recipientStoreEnabled('user', '/map', search, demo, 'false')).toBe(false)
    for (const role of ['admin', 'leader', 'developer']) {
      expect(recipientStoreEnabled(role, '/map', search, demo, 'true')).toBe(false)
    }
  }
})

test.each(['', '?cardId=0', '?cardId=-1', '?cardId=NaN', '?cardId=1.5', '?cardId=9007199254740992',
  '?cardId=1&cardId=2', '?cardId=1&informalId=2', '?cardId=1&assignmentMap=3',
  '?informalId=2&informalChildId=3', '?cardId=1&buildingId=3', '?cardId=1&openEvent=3',
  '?cardId=1&scope=regularVisits', '?cardId=1&addr=place', '?cardIds=1,2'])('mixed or invalid target stays outside retention: %s', search => {
  expect(personalMapTarget('/map', search)).toBeNull()
})

test('only exact map routes qualify', () => {
  expect(personalMapTarget('/map', '?cardId=1')).toBe('card')
  expect(personalMapTarget('/map', '?informalId=2')).toBe('informal')
  expect(personalMapTarget('/territory', '?cardId=1')).toBeNull()
})
