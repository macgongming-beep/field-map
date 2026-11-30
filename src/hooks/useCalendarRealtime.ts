// Phase 2: 캘린더·배정 Realtime 전담 hook
//
// 이전: useUserChats가 calendar_events, event_card_assignments,
//       event_card_assignment_cards 까지 구독하면서 N×6 증폭 발생
// 이후: 전용 hook이 변경 신호를 받아 useStore.refetchSlices(['calendar']) 만 호출
//       (전체 fetchAll 대신 calendar slice만 refetch)
//
// 채팅 hook(useUserChats)은 자기 도메인(채팅) 신호만 받음.

import { useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { subscribeWithRecovery } from '../lib/realtimeRecovery'
import { CART_APPLICATIONS_ENABLED } from '../config/features'
import { calendarNavigationReuseEnabled } from './calendarNavigationCache'
import { groupServiceEnabled } from '../features/groupService/model'
import { notifyGroupParticipantsChanged } from '../features/groupService/participantChanges'
import { calendarTerritoryRefreshEnabled } from './calendarTerritoryRefresh'
import { calendarInitialRecoveryEnabled, subscribeCalendarConnection } from './calendarConnectionRecovery'

type ParticipantSignal = { new?: { event_id?: unknown }; old?: { event_id?: unknown } }

export function useCalendarRealtime(
  onChange: (updatedEventIds?: number[], reason?: 'connection-ready') => void,
  options?: { enabled?: boolean; debounceMs?: number; invalidate?: () => void;
    onParticipants?: (eventIds: number[] | null) => void },
) {
  const enabled = options?.enabled !== false
  const debounceMs = options?.debounceMs ?? 2000  // 연속 이벤트 묶음 처리
  const initialRecovery = calendarInitialRecoveryEnabled()

  // 콜백 ref로 클로저 갱신 비용 줄임
  const cbRef = useRef(onChange)
  useEffect(() => { cbRef.current = onChange }, [onChange])
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options }, [options])

  useEffect(() => {
    if (!enabled) return

    let pending: ReturnType<typeof setTimeout> | null = null
    let active = true
    let connectionRecovery = false
    let broad = false
    let needsTerritory = false
    const calendarUpdates = new Set<number>()
    let unknownParticipant = false
    const participantIds = new Set<number>()
    const groupChanges = new Set<number>()
    const schedule = () => {
      if (!active) return
      if (calendarNavigationReuseEnabled()) optionsRef.current?.invalidate?.()
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        const all = broad
        const connection = connectionRecovery
        connectionRecovery = false
        const updates = !needsTerritory && calendarUpdates.size ? [...calendarUpdates] : undefined
        const ids = unknownParticipant ? null : [...participantIds]
        broad = false
        needsTerritory = false
        calendarUpdates.clear()
        unknownParticipant = false
        participantIds.clear()
        if (groupChanges.size) {
          notifyGroupParticipantsChanged([...groupChanges])
          groupChanges.clear()
        }
        if (connection) cbRef.current(undefined, 'connection-ready')
        else if (all) cbRef.current(updates)
        else optionsRef.current?.onParticipants?.(ids)
      }, debounceMs)
    }
    const trigger = () => { broad = true; needsTerritory = true; schedule() }
    const calendarChanged = (payload: { eventType?: string; new?: { id?: unknown } }) => {
      const id = payload?.new?.id
      if (!calendarTerritoryRefreshEnabled() || payload?.eventType !== 'UPDATE'
        || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) { trigger(); return }
      broad = true
      calendarUpdates.add(id)
      schedule()
    }
    const participants = (payload: { new?: { event_id?: unknown }; old?: { event_id?: unknown } }) => {
      const ids = [payload?.new?.event_id, payload?.old?.event_id]
        .filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
      // DELETE may expose only the primary key. Refresh loaded participants,
      // never guess the parent or expand to territory reads.
      if (!ids.length) unknownParticipant = true
      ids.forEach(id => participantIds.add(id))
      schedule()
    }

    let channel = supabase
      .channel(`calendar_sync:${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events' }, calendarChanged)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_card_assignments' }, trigger)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_card_assignment_cards' }, trigger)
    if (calendarNavigationReuseEnabled()) {
      channel = channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'event_restaurant_assignments' }, trigger)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'event_participants' }, participants)
    }
    if (CART_APPLICATIONS_ENABLED) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: 'event_cart_applications' }, trigger)
    }
    if (groupServiceEnabled()) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: 'group_participant_signals' }, (payload: ParticipantSignal) => {
        const id = payload.new?.event_id ?? payload.old?.event_id
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return
        groupChanges.add(id)
        participants({ new: { event_id: id } })
      })
    }
    // 재연결 시 끊긴 동안 놓친 일정 변경 catch-up
    const recover = () => {
      if (!active) return
      if (groupServiceEnabled()) notifyGroupParticipantsChanged(null)
      if (initialRecovery) { connectionRecovery = true; trigger() }
      else cbRef.current()
    }
    const stopConnection = initialRecovery ? subscribeCalendarConnection(channel, recover) : undefined
    if (!initialRecovery) subscribeWithRecovery(channel, recover)

    return () => {
      active = false
      stopConnection?.()
      if (pending) clearTimeout(pending)
      supabase.removeChannel(channel)
    }
  }, [enabled, debounceMs, initialRecovery])
}
