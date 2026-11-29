import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import { DesktopMap } from './DesktopMap'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/toast', () => ({ showToast: toast }))
vi.mock('./MapCanvas', () => ({ MapCanvas: ({ onMapClick, onOpenActionMenu }: { onMapClick?: (lat: number, lng: number) => void; onOpenActionMenu?: () => void }) =>
  <><button onClick={onOpenActionMenu}>지도 작업</button><button onClick={() => onMapClick?.(37, 127)}>Pick child location</button></> }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

test.each(['success', 'rejected'])('PC child save releases pending state after %s', async outcome => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let resolve!: (ok: boolean) => void, reject!: (error: Error) => void
  const save = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no }))
  const props = { language: 'ko', actualRole: 'admin', currentVisitor: 'Admin', buildings: [], cards: [],
    cardBoundaries: [], serviceSessions: [], visitHistories: [], specialPeriods: [], calendarEvents: [],
    eventRestaurantAssignments: [], focusedCardIds: [], focusedInformalId: 1,
    informalAssets: [{ id: 1, name: 'Parent', kind: '비공식구역', imageUrl: '', imagePath: '', uploadedBy: 'Admin', createdAt: '', archived: false, groupId: null, lat: 37, lng: 127 }],
    onCreateInformalPlace: save }
  render(<MemoryRouter><DesktopMap {...props as never} /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: /지도 작업/ }))
  fireEvent.click(screen.getByRole('button', { name: '+ 거점', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Pick child location' }))
  fireEvent.change(screen.getByPlaceholderText('예: 롯데백화점 앞'), { target: { value: 'Child' } })
  fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }))
  expect((screen.getByRole('button', { name: '저장 중…' }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { if (outcome === 'success') resolve(true); else reject(Error('unconfirmed write')) })
  if (outcome === 'success') expect(screen.queryByPlaceholderText('예: 롯데백화점 앞')).toBeNull()
  else {
    expect((screen.getByRole('button', { name: '저장', exact: true }) as HTMLButtonElement).disabled).toBe(false)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('확인하지 못했습니다'), 'error')
  }
  expect(save).toHaveBeenCalledTimes(1)
})
