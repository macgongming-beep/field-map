import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { CalendarEvent, TerritoryCard } from '../types'
import { DesktopCalendar } from './DesktopCalendar'
import * as groupServiceModel from '../features/groupService/model'
import { ServiceLabelContext } from '../hooks/useServiceLabels'
const placeReads = vi.hoisted(() => vi.fn())
vi.mock('../lib/placeLabels', () => ({ readPlaceLabels: placeReads }))

vi.mock('./assignment/AssignmentEditor', () => ({
  AssignmentEditor: ({ cards, canEdit }: { cards: TerritoryCard[]; canEdit: boolean }) => (
    <div data-testid="assignment-editor">
      <span>{canEdit ? '편집 가능' : '읽기 전용'}</span>
      <span>{cards.map((card) => card.name).join(',')}</span>
    </div>
  ),
}))

vi.mock('./CommentSection', () => ({
  CommentSection: ({ headerRight }: { headerRight?: ReactNode }) => <div data-testid="comments">{headerRight}</div>,
}))

vi.mock('./ChatRoom', () => ({
  ChatRoom: () => <div data-testid="chat-room" />,
}))

vi.mock('../features/groupService/GroupServiceDetail', () => ({
  GroupServiceDetail: ({ event, commentEntry }: { event: CalendarEvent; commentEntry?: { eventId: number; commentId: number; requestKey: string } }) => (
    <div data-testid="group-detail" data-event-id={event.id} data-comment-id={commentEntry?.commentId}
      data-comment-event-id={commentEntry?.eventId} data-entry-key={commentEntry?.requestKey} />
  ),
}))

function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>
}

function localDateString() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const cards = [
  { id: 1, name: '인도자 담당 구역', assignedLeader: '인도자', assignedLeaders: ['인도자'] },
  { id: 2, name: '다른 인도자 구역', assignedLeader: '다른 사람', assignedLeaders: ['다른 사람'] },
] as TerritoryCard[]

const event = {
  id: 91,
  date: localDateString(),
  time: '10:00',
  title: '오전 봉사',
  type: '주택',
  place: '회관',
  leader: '인도자',
  leaders: ['인도자'],
  card: '',
  hasMeeting: true,
  allowApplications: true,
  applicants: ['봉사자'],
  guests: [],
  assigned: [],
  cardAssignments: [],
  memo: '',
} satisfies CalendarEvent

function calendarProps(overrides: Record<string, unknown> = {}) {
  return {
    currentVisitor: '관리자',
    cards,
    events: [event],
    role: 'admin',
    actualRole: 'admin',
    specialPeriods: [],
    onApplyToEvent: vi.fn(),
    onAssignCardToEventParticipant: vi.fn(),
    onAssignCardsToEventParticipantsBulk: vi.fn(),
    onAddParticipant: vi.fn(),
    onCreateEvent: vi.fn(),
    onCreateRepeatEvents: vi.fn(),
    onDeleteEvent: vi.fn(),
    onDeleteEventSeries: vi.fn(),
    onLinkEventsToSeries: vi.fn(),
    onRemoveParticipant: vi.fn(),
    onUpdateEvent: vi.fn(),
    onUpdateEventSeries: vi.fn(),
    onCreateSpecialPeriod: vi.fn(),
    onDeleteSpecialPeriod: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  placeReads.mockReset()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
test.each([91, 92])('shared desktop teams keep restaurant names from source %s without full buildings', async sourceEventId => {
  placeReads.mockResolvedValue([{ id: 31, cardId: 2, name: 'Other team restaurant', address: 'Address', lat: 1, lng: 1, units: [] }])
  const shared = { ...event, assignmentStatus: 'shared', assignmentTogetherIds: sourceEventId === event.id ? undefined : [event.id, sourceEventId], cardAssignments: [
    { id: 1, eventId: event.id, userName: '봉사자', assignedCardId: 1, teamKey: 'a' },
    { id: 2, eventId: event.id, userName: 'Other team member', assignedCardId: null, teamKey: 'b' },
  ] }
  render(<MemoryRouter><ServiceLabelContext.Provider value={{ storePlaces: false, revision: 0 }}>
    <DesktopCalendar {...(calendarProps({ events: [shared], buildings: [], eventRestaurantAssignments: [
      { id: 9, eventId: sourceEventId, userName: 'Other team member', buildingId: 31, unitId: null },
      { id: 10, eventId: 999, userName: 'Other team member', buildingId: 32, unitId: null },
    ] }) as never)} />
  </ServiceLabelContext.Provider></MemoryRouter>)
  expect(await screen.findByText('Other team restaurant')).toBeTruthy()
  expect(screen.getByText('Other team member')).toBeTruthy()
  expect(placeReads).toHaveBeenCalledWith([31], [])
})
test.each(['true', 'false'])('desktop comment link is independent of chat retirement=%s without demo defaults', async (flag) => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_GROUP_SERVICE_ENABLED', 'true')
  vi.stubEnv('VITE_CHAT_DISABLED', flag)
  // Exercise the future rollout combination without weakening the real demo-only guard.
  vi.spyOn(groupServiceModel, 'groupServiceEnabled').mockReturnValue(true)
  const target = { ...event, id: 92, date: '2031-02-11', groupServiceScope: true }
  render(<MemoryRouter initialEntries={['/calendar?openEvent=92&comment=123&keep=1']}>
    <DesktopCalendar {...(calendarProps({ events: [event, target] }) as never)} />
    <LocationProbe />
  </MemoryRouter>)
  const detail = await screen.findByTestId('group-detail')
  expect(detail.getAttribute('data-event-id')).toBe('92')
  expect(detail.getAttribute('data-comment-event-id')).toBe('92')
  expect(detail.getAttribute('data-comment-id')).toBe('123')
  expect(detail.getAttribute('data-entry-key')).toBeTruthy()
  expect(screen.queryByTestId('chat-room')).toBeNull()
  expect(screen.getByTestId('location').textContent).toBe('?keep=1')
})

test.each(['true', 'false'])('desktop keeps the comment link until its event arrives (chat retirement=%s)', async (flag) => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_CHAT_DISABLED', flag)
  vi.spyOn(groupServiceModel, 'groupServiceEnabled').mockReturnValue(true)
  const link = '/calendar?openEvent=92&comment=123&keep=1'
  const target = { ...event, id: 92, date: '2031-02-11', groupServiceScope: true }
  const view = (events: CalendarEvent[]) => <MemoryRouter initialEntries={[link]}>
    <DesktopCalendar {...(calendarProps({ events }) as never)} />
    <LocationProbe />
  </MemoryRouter>
  const { rerender } = render(view([]))
  expect(screen.getByTestId('location').textContent).toBe('?openEvent=92&comment=123&keep=1')
  expect(screen.queryByTestId('group-detail')).toBeNull()
  expect(screen.queryByTestId('chat-room')).toBeNull()

  rerender(view([event]))
  expect(screen.getByTestId('location').textContent).toBe('?openEvent=92&comment=123&keep=1')
  expect(screen.queryByTestId('group-detail')).toBeNull()

  rerender(view([event, target]))
  const detail = await screen.findByTestId('group-detail')
  expect(detail.getAttribute('data-event-id')).toBe('92')
  expect(detail.getAttribute('data-comment-event-id')).toBe('92')
  expect(detail.getAttribute('data-comment-id')).toBe('123')
  const entryKey = detail.getAttribute('data-entry-key')
  expect(entryKey).toBeTruthy()
  expect(screen.getByTestId('location').textContent).toBe('?keep=1')
  expect(screen.queryByTestId('chat-room')).toBeNull()

  rerender(view([event, { ...target, memo: 'refreshed' }]))
  expect(screen.getByTestId('group-detail').getAttribute('data-entry-key')).toBe(entryKey)
})

test('desktop legacy chat link still opens chat when enabled', async () => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.stubEnv('VITE_CHAT_DISABLED', 'false')
  render(<MemoryRouter initialEntries={['/calendar?openChat=91&keep=1']}>
    <DesktopCalendar {...(calendarProps() as never)} />
    <LocationProbe />
  </MemoryRouter>)
  expect(await screen.findByTestId('chat-room')).toBeTruthy()
  expect(screen.getByTestId('location').textContent).toBe('?keep=1')
})

test.each(['openChat', 'openEvent'])('retired desktop %s link selects the event day and keeps comments, not chat', async (param) => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubEnv('VITE_CHAT_DISABLED', 'true')
  render(<MemoryRouter initialEntries={[`/calendar?${param}=91`]}>
    <DesktopCalendar {...(calendarProps() as never)} />
  </MemoryRouter>)
  expect(await screen.findByTestId('comments')).toBeTruthy()
  expect(screen.queryByTestId('chat-room')).toBeNull()
  expect(screen.queryByRole('button', { name: '채팅 열기' })).toBeNull()
})

async function openAssignment(overrides: Record<string, unknown> = {}) {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <DesktopCalendar {...(calendarProps(overrides) as never)} />
    </MemoryRouter>,
  )
  await user.click(screen.getByRole('button', { name: '봉사 팀 구성 & 배정' }))
  return screen.getByTestId('assignment-editor')
}

describe('PC 일정 배정 권한', () => {
  test('운영 전환에서는 집단 화면을 꺼도 다른 인도자의 구역까지 대신 배정한다', async () => {
    vi.stubEnv('VITE_DEMO_MODE','false');vi.stubEnv('VITE_GROUP_SERVICE_ENABLED','false')
    vi.stubEnv('VITE_ASSIGNMENT_REVISION_ENABLED','true')
    const editor=await openAssignment({currentVisitor:'다른 인도자',role:'leader',actualRole:'leader'})
    expect(editor.textContent).toContain('편집 가능')
    expect(editor.textContent).toContain('인도자 담당 구역,다른 인도자 구역')
  })
  test('관리자는 화면 모드와 무관하게 모든 구역을 편집한다', async () => {
    const editor = await openAssignment({ role: 'leader', actualRole: 'admin' })

    expect(editor.textContent).toContain('편집 가능')
    expect(editor.textContent).toContain('인도자 담당 구역,다른 인도자 구역')
  })

  test('인도자는 자신에게 배정된 구역만 편집한다', async () => {
    const editor = await openAssignment({
      currentVisitor: '인도자',
      role: 'leader',
      actualRole: 'leader',
    })

    expect(editor.textContent).toContain('편집 가능')
    expect(editor.textContent).toContain('인도자 담당 구역')
    expect(editor.textContent).not.toContain('다른 인도자 구역')
  })

  test('신청자가 일곱 명을 넘어도 전부 보여 준다', () => {
    const applicants = Array.from({ length: 10 }, (_, index) => `신청자${index + 1}`)
    render(
      <MemoryRouter>
        <DesktopCalendar {...(calendarProps({ events: [{ ...event, applicants }] }) as never)} />
      </MemoryRouter>,
    )

    expect(screen.getByText('신청자10')).toBeTruthy()
    expect(screen.queryByText('+3')).toBeNull()
  })

  test('봉사 일정 상세에는 댓글 기능을 유지한다', () => {
    render(
      <MemoryRouter>
        <DesktopCalendar {...(calendarProps() as never)} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('comments')).toBeTruthy()
  })

  test('일반 사용자와 인도자에게 일정 추가 진입점을 노출하지 않는다', () => {
    const { rerender } = render(
      <MemoryRouter>
        <DesktopCalendar {...(calendarProps({ role: 'user', actualRole: 'user' }) as never)} />
      </MemoryRouter>,
    )

    expect(screen.queryAllByRole('button', { name: '+ 일정 추가' })).toHaveLength(0)

    rerender(
      <MemoryRouter>
        <DesktopCalendar {...(calendarProps({ role: 'leader', actualRole: 'leader' }) as never)} />
      </MemoryRouter>,
    )

    expect(screen.queryAllByRole('button', { name: '+ 일정 추가' })).toHaveLength(0)
  })
})
