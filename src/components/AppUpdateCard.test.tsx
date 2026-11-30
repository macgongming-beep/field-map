import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AppUpdateCard } from './AppUpdateCard'
import { AppUpdateNotice } from './AppUpdateNotice'
import { setCurrentLang } from '../i18n'

const state = vi.hoisted(() => ({ available: false, listener: null as (() => void) | null,
  check: vi.fn(), apply: vi.fn() }))
vi.mock('../lib/pwa', () => ({
  isUpdateAvailable: () => state.available,
  onUpdateAvailable: (listener: () => void) => { state.listener = listener; return () => { state.listener = null } },
  checkForUpdate: state.check,
  applyUpdate: state.apply,
}))
beforeEach(() => { state.available = false; state.check.mockReset(); state.apply.mockReset(); setCurrentLang('ko') })
afterEach(() => { cleanup(); document.querySelector('meta[name="field-map-build"]')?.remove(); setCurrentLang('ko') })

test('mobile always exposes manual check and the actual loaded HTML build, never claims latest before checking', async () => {
  const meta = document.createElement('meta'); meta.name = 'field-map-build'; meta.content = '20261130070000'; document.head.append(meta)
  state.check.mockResolvedValue(false)
  render(<AppUpdateCard variant="mobile" />)
  expect(screen.getByText('실행 버전: 20261130070000')).toBeTruthy()
  expect(screen.queryByText(/새 업데이트가 없습니다/)).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '업데이트 확인' })))
  expect(state.check).toHaveBeenCalledOnce()
  expect(screen.getByText(/새 업데이트가 없습니다/)).toBeTruthy()
})

test('failed check keeps a retry and never reports latest; success can recover', async () => {
  state.check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false)
  render(<AppUpdateCard variant="mobile" />)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '업데이트 확인' })))
  expect(screen.getByText(/업데이트를 확인하지 못했습니다/)).toBeTruthy()
  expect(screen.queryByText(/새 업데이트가 없습니다/)).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '업데이트 확인' })))
  expect(screen.queryByText(/업데이트를 확인하지 못했습니다/)).toBeNull()
  expect(screen.getByText(/새 업데이트가 없습니다/)).toBeTruthy()
})

test('checking does not apply an update; applying remains an explicit click', async () => {
  state.check.mockImplementation(async () => { state.available = true; state.listener?.(); return true })
  render(<AppUpdateCard variant="mobile" />)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '업데이트 확인' })))
  expect(state.apply).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '지금 업데이트' })))
  expect(state.apply).toHaveBeenCalledOnce()
})

test('notice catches an update arriving between render and subscription', () => {
  const before = state.available
  Object.defineProperty(state, 'available', { configurable: true, get: vi.fn().mockReturnValueOnce(before).mockReturnValue(true) })
  render(<AppUpdateNotice />)
  expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeTruthy()
  Object.defineProperty(state, 'available', { configurable: true, writable: true, value: false })
})

test.each([['en', 'Check for updates'], ['zh', '检查更新']] as const)('manual check is translated in %s', (language, label) => {
  setCurrentLang(language)
  render(<AppUpdateCard variant="mobile" />)
  expect(screen.getByRole('button', { name: label })).toBeTruthy()
})
