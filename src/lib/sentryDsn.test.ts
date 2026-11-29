import { afterEach, expect, test, vi } from 'vitest'
import { normalizeSentryDsn } from './sentryDsn'

const sdk = vi.hoisted(() => ({ init: vi.fn(), getClient: vi.fn(), setUser: vi.fn() }))
vi.mock('@sentry/react', () => ({ ...sdk, browserTracingIntegration: vi.fn(), replayIntegration: vi.fn() }))
import { initSentry, setSentryUser, clearSentryUser } from './sentry'
import { LoadDeadlineError } from './loadDeadline'
import { SupersededReadError } from '../hooks/supersededRead'

const valid = 'https://publicKey@o123.ingest.us.sentry.io/456'
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks() })

test.each([undefined, '', '   '])('empty DSN remains optional: %s', value => {
  expect(normalizeSentryDsn(value)).toBeUndefined()
  vi.stubEnv('VITE_SENTRY_DSN', value)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  initSentry()
  expect(sdk.init).not.toHaveBeenCalled()
})

test.each([`Sentry.init({dsn: "${valid}"});`, 'not-a-url', 'https://example.com/456',
  'https://key:private@example.com/456', 'http://key@example.com/456',
  `${valid}?secret=example`, `${valid}#fragment`, 'https://key@example.com/project'])('rejects invalid DSN without exposing it: %s', value => {
  expect(() => normalizeSentryDsn(value)).toThrow('HTTPS public DSN URL')
  vi.stubEnv('VITE_SENTRY_DSN', value)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  initSentry()
  expect(sdk.init).not.toHaveBeenCalled()
  expect(warn).toHaveBeenCalledExactlyOnceWith('[sentry] Invalid VITE_SENTRY_DSN; monitoring disabled')
})

test('valid trimmed DSN initializes the existing privacy-protected client', () => {
  vi.stubEnv('VITE_SENTRY_DSN', `  ${valid}\n`)
  initSentry()
  expect(sdk.init).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ dsn: valid,
    sendDefaultPii: false, beforeSend: expect.any(Function), beforeBreadcrumb: expect.any(Function) }))
  expect(normalizeSentryDsn('https://key@sentry.example.com/prefix/42')).toBe('https://key@sentry.example.com/prefix/42')
})

test('user scope is not changed when monitoring has no client', () => {
  sdk.getClient.mockReturnValue(undefined)
  setSentryUser({ id: 1, name: 'test' }); clearSentryUser()
  expect(sdk.setUser).not.toHaveBeenCalled()
  sdk.getClient.mockReturnValue({})
  setSentryUser({ id: 1, name: 'test' }); clearSentryUser()
  expect(sdk.setUser.mock.calls).toEqual([[{ id: '1', username: 'test' }], [null]])
})

test('timeout diagnostics are sent, while other errors including unhandled cancellations remain visible', () => {
  vi.stubEnv('VITE_SENTRY_DSN', valid)
  initSentry()
  const { beforeSend } = sdk.init.mock.calls[0][0]
  const diagnostics = { operation: 'foreground' as const, timeoutMs: 45_000, elapsedMs: 49_000,
    started: { visibility: 'visible', online: true }, ended: { visibility: 'visible', online: false } }
  const event = { tags: { existing: 'yes' }, extra: { token: '3f2a9c1e-7b4d-4e8a-9f10-2c3d4e5f6a7b' } }
  const result = beforeSend(event, { originalException: new LoadDeadlineError(diagnostics) })
  expect(result.tags).toEqual({ existing: 'yes', load_operation: 'foreground' })
  expect(result.contexts.load_deadline).toEqual(diagnostics)
  expect(result.extra.token).toBe('[redacted]')
  for (const error of [new Error('offline'), new SupersededReadError('Building read superseded')]) {
    expect(beforeSend({ message: error.message }, { originalException: error })).toEqual({ message: error.message })
  }
})
