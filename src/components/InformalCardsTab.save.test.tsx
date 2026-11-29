import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { InformalCardsTab } from './InformalCardsTab'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/toast', () => ({ showToast: toast }))
vi.mock('../lib/imageCompress', () => ({ compressImage: async (file: File) => ({ file, finalSize: file.size, width: 1, height: 1 }) }))
vi.mock('./MapCanvas', () => ({ MapCanvas: ({ onMapClick }: { onMapClick: (lat: number, lng: number) => void }) =>
  <button onClick={() => onMapClick(37, 127)}>Select point</button> }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); sessionStorage.clear() })

test.each(['success', 'failure'])('place save releases the button after %s without repeating the write', async outcome => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let resolve!: (value: boolean) => void, reject!: (reason: unknown) => void
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no })
  const save = vi.fn(() => promise)
  render(<InformalCardsTab role="admin" currentVisitor="Admin" informalAssets={[]} informalGroups={[]}
    onCreatePlace={save} onUpload={async () => ({ ok: true })} onDelete={async () => true}
    onCreateGroup={async () => null} onRenameGroup={async () => true} onDeleteGroup={async () => true}
    onMoveAsset={async () => true} expandedStateKey="review-test" />)
  fireEvent.click(screen.getByRole('button', { name: '+ 장소 추가' }))
  fireEvent.click(screen.getByRole('button', { name: 'Select point' }))
  fireEvent.change(screen.getByPlaceholderText('예: 명지대(함박관)'), { target: { value: 'Place' } })
  fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }))
  expect((screen.getByRole('button', { name: '저장 중…' }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { if (outcome === 'success') resolve(true); else reject(Error('read failed')) })
  if (outcome === 'success') {
    await waitFor(() => expect(screen.queryByText('비공식 봉사 장소 추가')).toBeNull())
  } else {
    expect((screen.getByRole('button', { name: '저장', exact: true }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByPlaceholderText('예: 명지대(함박관)') as HTMLInputElement).value).toBe('Place')
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('새로고침'), 'error')
  }
  expect(save).toHaveBeenCalledTimes(1)
})

test('photo queue releases controls and continues to the next file after an unexpected upload rejection', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const upload = vi.fn().mockRejectedValueOnce(Error('unconfirmed write')).mockResolvedValueOnce({ ok: true })
  render(<InformalCardsTab role="admin" currentVisitor="Admin" informalAssets={[]} informalGroups={[]}
    onUpload={upload} onDelete={async () => true} onCreateGroup={async () => null}
    onRenameGroup={async () => true} onDeleteGroup={async () => true} onMoveAsset={async () => true} />)
  const input = document.querySelector('input[type=file]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['a'], 'first.png', { type: 'image/png' }), new File(['b'], 'second.png', { type: 'image/png' })] } })
  fireEvent.click(screen.getByRole('button', { name: '2개 업로드' }))
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(input.disabled).toBe(false))
  expect(screen.queryByRole('button', { name: '진행 중...' })).toBeNull()
  expect(screen.getByRole('button', { name: '완료 항목 비우기' })).not.toBeNull()
})
