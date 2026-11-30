import { supabase } from './supabase'
import { getAuthToken } from './authToken'
import { restaurantBrowseEnabled } from './restaurantBrowseFlag'
import { createRecipientPreview } from './recipientPreview'
import { assignedServiceScope } from '../utils/cardServiceScope'
import { isReturnVisitDetailPath } from '../utils/returnVisitDetailPath'
import { returnDetailRetentionEnabled } from './returnDetailRetention'
import { isFocusedReturnVisitMap, returnMapRetentionEnabled } from './returnMapRetention'
import { personalMapRetentionEnabled, personalMapTarget } from './personalMapRetention'
import { recentSessionScope } from '../hooks/serviceSessionReadScope'
import type { CalendarEvent } from '../types'

/** Only the real recipient workflow opts in; unsupported views retain the full store. */
export function recipientStoreEnabled(role: string, pathname: string, search: string, demo: string | undefined, enabled?: string) {
  if ((enabled ?? demo) !== 'true' || role !== 'user') return false
  if (personalMapRetentionEnabled(undefined, demo) && personalMapTarget(pathname, search)) return true
  if (returnMapRetentionEnabled(undefined, demo) && isFocusedReturnVisitMap(pathname, search)) return true
  if (returnDetailRetentionEnabled(undefined, demo) && isReturnVisitDetailPath(pathname)) return true
  // Personal settings need no full territory snapshot. Switching modes here
  // remounts AppSession and reloads every slice on both legs of navigation.
  if ([
    '/', '/home', '/territory', '/calendar',
    '/settings', '/profile', '/privacy',
    '/notification-settings', '/location-permission-settings',
    '/settings/profile', '/settings/notification', '/settings/location-permission',
  ].includes(pathname)) return true
  return pathname === '/map' && new URLSearchParams(search).has('assignmentMap')
}

export function createRecipientStoreReader(userName: string) {
  const token = getAuthToken()
  let api = createRecipientPreview(userName, { includeHistories: false, includeSummaries: false })
  let active = true
  let pending: ReturnType<typeof load> | undefined
  let allowed: Set<number> | null = null
  let metadataScope: number[] | null = null
  let detailTarget = 'full'
  let calendarSnapshot: CalendarEvent[] | undefined
  let snapshotBaseline: string | null | undefined
  let generation = 0
  const check = () => { if (!active || !token || getAuthToken() !== token) throw new Error('Recipient store session changed') }
  async function pages<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
    const result: T[] = []
    for (let from = 0; ; from += 1000) {
      check()
      const response = await query(from, from + 999)
      check()
      if (response.error) throw response.error
      if (!Array.isArray(response.data)) throw new Error('Invalid recipient scope response')
      result.push(...response.data as T[])
      if (response.data.length < 1000) return result
    }
  }
  async function scopeIds(calendar?: CalendarEvent[], knownEventIds?: readonly number[]) {
    check()
    const mapRetention = personalMapRetentionEnabled()
    const since = recentSessionScope('user', userName, 'true')!.since
    const [eventCardIds, assigned, sessions, returnVisitScope, restaurantBuildings, restaurantUnits, restaurantAssignments] = await Promise.all([
      calendar ? calendar.flatMap(event => assignedServiceScope(event, userName).ids)
        : import.meta.env.VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED === 'true' ? api.assignmentCardIds(knownEventIds)
          : api.assignments().then(events => events.flatMap(event => assignedServiceScope(event, userName).ids)),
      pages<{ card_id: number }>((from, to) => supabase.from('card_assignments').select('card_id').eq('user_name', userName).order('card_id').range(from, to)),
      pages<{ primary_card_id: number | null; assigned_card_id?: number | null }>((from, to) => {
        const query = supabase.from('service_sessions').select(mapRetention ? 'primary_card_id,assigned_card_id' : 'primary_card_id').eq('user_name', userName)
        // Match maps' recent-session cards as well as the existing active-session scope.
        // An extra day covers local/UTC dates; missing service dates use started_at.
        return (mapRetention ? query.or(`and(status.eq.active,ended_at.is.null),service_date.gte.${since},and(service_date.is.null,started_at.gte.${since})`)
          : query.eq('status', 'active').is('ended_at', null)).order('id').range(from, to)
      }),
      supabase.rpc('get_recipient_return_visit_card_ids', { p_token: token }),
      restaurantBrowseEnabled() ? [] : pages<{ card_id: number }>((from, to) => supabase.from('buildings').select('id,card_id').eq('is_restaurant', true).order('id').range(from, to)),
      restaurantBrowseEnabled() ? [] : pages<{ building_id: number }>((from, to) => supabase.from('units').select('id,building_id').eq('is_restaurant', true).order('id').range(from, to)),
      pages<{ building_id: number }>((from, to) => supabase.from('event_restaurant_assignments').select('id,building_id').eq('user_name', userName).order('id').range(from, to)),
    ])
    check()
    if (returnVisitScope.error) throw returnVisitScope.error
    if (!Array.isArray(returnVisitScope.data) || returnVisitScope.data.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new Error('Invalid return-visit scope response')
    }
    const restaurantCardIds = restaurantBuildings.map((row) => row.card_id)
    const buildingIds = [...new Set([...restaurantUnits, ...restaurantAssignments].map((row) => row.building_id))]
    for (let from = 0; from < buildingIds.length; from += 100) {
      const rows = await pages<{ card_id: number }>((start, end) => supabase.from('buildings').select('id,card_id')
        .in('id', buildingIds.slice(from, from + 100)).order('id').range(start, end))
      restaurantCardIds.push(...rows.map((row) => row.card_id))
    }
    const ids = [...new Set([
      ...eventCardIds,
      ...assigned.map((row) => row.card_id), ...sessions.flatMap((row) => [row.primary_card_id, ...(mapRetention ? [row.assigned_card_id] : [])].filter((id): id is number => id != null)),
      ...restaurantCardIds,
      ...returnVisitScope.data as number[],
    ])].sort((a, b) => a - b)
    return ids
  }
  async function detailIds(calendar?: CalendarEvent[], knownEventIds?: readonly number[]) {
    if (detailTarget.startsWith('event:')) {
      const [, eventId, cardId] = detailTarget.split(':')
      const events = calendar ?? await api.assignments()
      check()
      return [...new Set(assignedServiceScope(events.find(event => event.id === Number(eventId)), userName,
        cardId ? Number(cardId) : undefined).ids)].sort((a, b) => a - b)
    }
    const ids = await scopeIds(calendar, knownEventIds)
    return detailTarget.startsWith('card:') ? ids.filter(id => id === Number(detailTarget.slice(5))) : ids
  }
  async function load() {
    const requestGeneration = generation
    const baseline = snapshotBaseline
    const ids = await detailIds(calendarSnapshot)
    check()
    if (requestGeneration !== generation) throw new Error('Recipient store scope changed')
    const details = await (baseline === undefined ? api.reader.prefetch(ids) : api.reader.prefetch(ids, { baseline })).details
    check()
    if (requestGeneration !== generation) throw new Error('Recipient store scope changed')
    allowed = new Set(ids)
    return details
  }
  return {
    async discover(calendar?: CalendarEvent[], knownEventIds?: readonly number[]) {
      const requestGeneration = generation
      const ids = await scopeIds(calendar, knownEventIds)
      check()
      if (requestGeneration !== generation) throw new Error('Recipient store scope changed')
      metadataScope = ids
    },
    setDetailTarget(target: string) {
      if (detailTarget === target) return
      detailTarget = target
      ++generation
      pending = undefined
    },
    read() { return pending ??= load() },
    async unchangedScope(calendar?: CalendarEvent[], knownEventIds?: readonly number[]) {
      const ids = await detailIds(calendar, knownEventIds)
      check()
      return allowed != null && ids.length === allowed.size && ids.every((id) => allowed!.has(id)) ? ids : null
    },
    resume() {
      if (!active) { api = createRecipientPreview(userName, { includeHistories: false, includeSummaries: false }); pending = undefined; allowed = null; metadataScope = null; detailTarget = 'full'; calendarSnapshot = undefined; snapshotBaseline = undefined; active = true }
    },
    allowsCard(id: number) { return allowed == null || allowed.has(id) },
    validateCards(cardIds: number[]) {
      check()
      const available = new Set(cardIds)
      const expected = metadataScope ?? (allowed ? [...allowed] : null)
      if (expected && expected.some((id) => !available.has(id))) throw new Error('A requested card is unavailable')
    },
    get scoped() { return metadataScope != null || allowed != null },
    cardIds() { check(); if (metadataScope) return [...metadataScope]; if (!allowed) throw new Error('Missing recipient card scope'); return [...allowed] },
    refresh(calendar?: CalendarEvent[], baseline?: string | null) {
      check()
      generation += 1
      calendarSnapshot = calendar
      snapshotBaseline = import.meta.env.VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED === 'true' ? baseline : undefined
      pending = undefined
      api.reader.invalidate()
    },
    dispose() { active = false; generation += 1; api.dispose() },
  }
}
