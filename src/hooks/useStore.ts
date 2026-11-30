import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { routeStartupReadyEnabled } from '../lib/routeStartupReadiness'
import { settingsOnlyRead, settingsReadDemandEnabled, type StoreRoute } from '../lib/settingsReadDemand'
import { entryReadDemandEnabled, entryReadPlan } from '../lib/entryReadDemand'
import { recipientNavigationReadyEnabled } from '../lib/recipientNavigationReadiness'
import { recipientBuildingDemandEnabled, type RecipientBuildingRequest } from '../lib/recipientBuildingDemand'
import { personalMapRetentionEnabled } from '../lib/personalMapRetention'
import { usePersonalMapRead } from './usePersonalMapRead'
import { teamInformalAssignments } from '../utils/teamInformalAssignments'
import { fetchBuildingSignalProof, fetchChangedBuildings, fetchTerritoryClock, type TerritorySignal } from './territorySync'
import { CALENDAR_EVENT_COLUMNS, fetchUpdatedCalendarEvent } from './calendarEventRefresh'
import { calendarWindowEnabled, readScopedCalendar } from './calendarReadScope'
import { calendarTerritoryRefreshEnabled, onlyCalendarPresentationChanged } from './calendarTerritoryRefresh'
import {GROUP_DIRECTORY_CHANGED,parseGroupDirectory,directorySettings,mergeDirectorySettings} from '../features/groupService/directory'
import { parseServiceCalendarScope, serviceCalendarReadReuseEnabled } from './serviceCalendarScope'
import { calendarCachedScreenEnabled, calendarNavigationReuseEnabled, readCalendarNavigationCache, type CalendarSnapshot } from './calendarNavigationCache'
import { readCalendarParticipants } from './calendarParticipants'
import { assertUnassignedCalendarEvent, calendarApplicationRefreshEnabled } from './calendarApplicationRefresh'
import { recentSessionScope } from './serviceSessionReadScope'
import { readScopedVisitHistories, scopedVisitHistoryEnabled, VISIT_HISTORY_COLUMNS } from './scopedVisitHistory'
import { buildingDemandEnabled, calendarZoneBuildingDemandEnabled, buildingDemandRank, needsBuildingSummaries, CALENDAR_BUILDING_COLUMNS, ZONE_BUILDING_COLUMNS, MAP_BUILDING_COLUMNS, toCalendarBuilding, toZoneBuilding, toMapBuilding, type BuildingDemand, type RawCalendarBuilding, type RawZoneBuilding, type RawMapBuilding } from './buildingDemand'
import { createHistoryCoverage, historyScope, scopedHistoryRecoveryEnabled } from './scopedHistoryRecovery'
import { createVisitSignalQueue, visitSignalDedupEnabled } from './visitSignalQueue'
import { readSnapshotParts, SupersededReadError } from './supersededRead'
import { sharedReadFreshnessEnabled } from './sharedReadFreshness'
import { sharedReadFailureGuardEnabled } from './sharedReadFailureGuard'
import { createSharedMutationRefresh } from './sharedMutationRefresh'
import { createTerritoryCheckpoint } from './territoryRealtimeContext'
import { recoverTerritoryBuildings } from './recoverTerritoryBuildings'
import { recoverRecipientBuildings, readRecipientBoundaries } from './recipientRecovery'
import { createCardBoundaryReader } from './cardBoundaryRecovery'
import { createRecipientStoreReader } from '../lib/recipientStore'
import { fetchCardSummaries } from '../lib/cardSummaries'
import { cardReadProjection } from './cardReadProjection'
import { recipientCardScopeEnabled } from '../lib/recipientCardScope'
import { supabase } from '../lib/supabase'
import { trackFetch } from '../lib/perfTracker'
import { calendarInitialRecoveryEnabled } from './calendarConnectionRecovery'
import { withLoadDeadline } from '../lib/loadDeadline'
import { retryVisitRecovery } from './retryVisitRecovery'
import { msg } from '../lib/msg'
import { showToast } from '../lib/toast'
import { findActivePeriodId } from '../utils/specialPeriod'
import { getRegionNames, setRegionsFromDatabase } from '../lib/regions'
import { applyCongregationSettings } from '../lib/congregationProfile'
import { lazyReturnVisitLogsEnabled } from './returnVisitLogReader'
import { isRestaurantAssignmentDeleted, resolvePlaceDeletionScope } from '../utils/placeDeletionSignal'
import type {
  Building,
  CalendarEvent,
  CardBoundary,
  EventInformalAssignment,
  EventRestaurantAssignment,
  InformalAsset,
  InformalGroup,
  Notice,
  RestaurantRequest,
  ReturnVisit,
  ReturnVisitLog,
  ServiceSession,
  SpecialPeriod,
  TerritoryCard,
  Unit,
  VisitHistory,
  PlaceDeletionSignal,
  Role,
} from '../types'
import {
  toBuilding,
  toCard,
  toCalendarEvent,
  toEventCardAssignment,
  toInformalAsset,
  toInformalGroup,
  toEventInformalAssignment,
  toEventRestaurantAssignment,
  mergeEventCardAssignments,
  toVisitHistory,
  toRestaurantRequest,
  toServiceSession,
  toCardBoundary,
  toNotice,
  recomputeCardStats,
  toUnit,
  compareUnitNumbers,
} from './storeTransforms'
import {
  makeNoticeMutations,
  makeSpecialPeriodMutations,
  makeTerritoryRegionMutations,
  makeCardBoundaryMutations,
  makeCalendarMutations,
  makeCardMutations,
  makeBuildingMutations,
  makeVisitMutations,
  makeRegularVisitMutations,
  makeServiceSessionMutations,
  makeEventAssignmentMutations,
  makeV2AssignmentMutations,
  makeRestaurantServiceMutations,
} from './storeMutations'
import type {
  RawBuilding,
  RawCard,
  RawCalendarEvent,
  RawEventCardAssignment,
  RawEventCardAssignmentCard,
  RawEventInformalAssignment,
  RawEventRestaurantAssignment,
  RawInformalAsset,
  RawInformalGroup,
  RawVisitHistory,
  RawRestaurantRequest,
  RawServiceSession,
  RawNotice,
  RawUnit,
} from './storeTransforms'

export function getCurrentVisitor(): string {
  return localStorage.getItem('currentVisitor') ?? ''
}

// 공용 dateUtils 로 통합 (기존 import 경로 호환을 위해 재export)
export { getLocalDateString } from '../utils/dateUtils'

// PostgREST 는 한 번에 최대 1,000행만 준다. 통계용 데이터는 끝까지 받아야
// 숫자가 조용히 줄어들지 않는다.
// Building pages are read together when the previous read showed more than one
// page; otherwise one after another. The row count is remembered per device so the
// next read can start the expected pages at once. A stale hint is bounded: at most
// BUILDING_HINT_PAGES pages are started from it (so at most two empty pages), and
// the first page's reported total decides the rest, BUILDING_PAGE_WAVE at a time.
// A full last page keeps reading; a row seen twice is kept once. Offset pages are
// not a snapshot: a row deleted between pages can shift another row past a page
// boundary unseen. The earlier serial read had the same limitation.
const BUILDING_TOTAL_HINT = 'fieldmap:buildingTotal'
const BUILDING_HINT_PAGES = 3
const BUILDING_PAGE_WAVE = 4
function buildingTotalHint() {
  try { const value = Number(window.localStorage.getItem(BUILDING_TOTAL_HINT)); return Number.isSafeInteger(value) && value > 0 ? value : 0 }
  catch { return 0 }
}
async function readBuildingPages(columns: string, pageSize: number): Promise<RawBuilding[]> {
  type Page = { page: RawBuilding[]; total: number | null }
  const readPage = async (from: number, count = false): Promise<Page> => {
    const res = await supabase.from('buildings').select(columns, count ? { count: 'exact' } : undefined).order('id').range(from, from + pageSize - 1)
    if (res.error) throw new Error('Building data load failed', { cause: res.error })
    return { page: (res.data ?? []) as unknown as RawBuilding[], total: res.count ?? null }
  }
  const settle = async (offsets: number[], countFirst: boolean) => {
    const results = await Promise.allSettled(offsets.map((from, index) => readPage(from, countFirst && index === 0)))
    for (const result of results) if (result.status === 'rejected') throw result.reason
    return results.map(result => (result as PromiseFulfilledResult<Page>).value)
  }
  const offsets = (start: number, end: number, limit: number) => {
    const list: number[] = []
    for (let from = start; from < end && list.length < limit; from += pageSize) list.push(from)
    return list
  }
  const hint = buildingTotalHint()
  // With a multi-page hint, start up to BUILDING_HINT_PAGES expected pages with the first.
  const pages = await settle(hint > pageSize ? offsets(0, hint, BUILDING_HINT_PAGES) : [0], true)
  const total = pages[0].total
  let next = pages.length * pageSize
  if (typeof total === 'number') {
    // The first page's total decides the remaining pages, read in bounded waves.
    while (pages.at(-1)!.page.length === pageSize && next < total) {
      const wave = offsets(next, total, BUILDING_PAGE_WAVE)
      pages.push(...await settle(wave, false))
      next = wave.at(-1)! + pageSize
    }
  }
  // Rows added meanwhile, or no total reported: keep reading until a short page.
  while (pages.at(-1)!.page.length === pageSize) {
    pages.push(await readPage(next))
    next += pageSize
  }
  const seen = new Set<number>()
  const rows: RawBuilding[] = []
  for (const { page } of pages) for (const row of page) if (!seen.has(row.id)) { seen.add(row.id); rows.push(row) }
  try { window.localStorage.setItem(BUILDING_TOTAL_HINT, String(rows.length)) } catch { /* hint only */ }
  return rows
}

async function fetchAllPages<T>(
  query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const pageSize = 1000
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const res = await query(from, from + pageSize - 1)
    if (res.error) return { data: rows, error: res.error }
    const page = res.data ?? []
    rows.push(...page)
    if (page.length < pageSize) break
  }
  return { data: rows, error: null }
}

/**
 * @param enabled 로그인했는가. false 면 아무것도 받지 않는다.
 *
 * 예전에는 로그인 화면에서도 전부 받았다 (App.tsx 는 인증 판단보다 먼저
 * useStore() 를 호출한다). 실측으로 API 만 약 2.2MB · 47개 요청이었다.
 */
export function useStore(enabled: boolean = true, role: Role = 'user', recipientUser?: string, requestedCalendarScope?: string, sessionUserName?: string, requestedBuildingDemand?: BuildingDemand, requestedPersonalMap?: { key: string; kind: 'card' | 'informal' }, requestedRecipientBuildings?: RecipientBuildingRequest, requestedRoute?: StoreRoute) {
  const settingsDemand = settingsReadDemandEnabled() && requestedRoute !== undefined
  const entryDemand = entryReadDemandEnabled() && requestedRoute !== undefined
  const settingsOnly = settingsOnlyRead(requestedRoute)
  const settingsOnlyRef = useRef(settingsOnly)
  settingsOnlyRef.current = settingsOnly
  const [businessReadRequired, setBusinessReadRequired] = useState(settingsOnly)
  const businessReadRequiredRef = useRef(settingsOnly)
  const deferredBusinessRevision = useRef(0)
  const loadedOnceRef = useRef(false)
  const personalMap = role === 'user' && recipientUser && personalMapRetentionEnabled() ? requestedPersonalMap : undefined
  const routeStartupReady = routeStartupReadyEnabled()
  const recipientNavigationReady = recipientNavigationReadyEnabled()
  const recipientBuildingDemand = recipientBuildingDemandEnabled(role, Boolean(recipientUser)) && requestedRecipientBuildings !== undefined
  const recipientMapVerifyReuse = recipientBuildingDemand && import.meta.env.VITE_RECIPIENT_MAP_VERIFY_REUSE_ENABLED === 'true'
  const [recipientToolEntry, setRecipientToolEntry] = useState<string | null>(null)
  const recipientBuildingScope = recipientBuildingDemand
    ? recipientToolEntry === requestedRecipientBuildings.entry ? 'full' : requestedRecipientBuildings.scope : 'full'
  const recipientBuildingScopeRef = useRef(recipientBuildingScope)
  recipientBuildingScopeRef.current = recipientBuildingScope
  const recipientRouteEntry = recipientBuildingDemand ? requestedRecipientBuildings.entry : undefined
  const requestRecipientBuildings = useCallback(() => {
    if (recipientRouteEntry) setRecipientToolEntry(recipientRouteEntry)
  }, [recipientRouteEntry])
  useEffect(() => {
    if (recipientToolEntry && recipientToolEntry !== recipientRouteEntry) setRecipientToolEntry(null)
  }, [recipientToolEntry, recipientRouteEntry])
  const sharedReadFreshness = sharedReadFreshnessEnabled()
  const resourceFreshness = sharedReadFreshness || calendarInitialRecoveryEnabled()
  const sharedReadFailureGuard = sharedReadFailureGuardEnabled()
  const sharedReadVersions = useRef({ cards: 0, sessions: 0, resources: 0 }).current
  // Old callbacks retain their old owner even after another account enables the store.
  const sharedReadOwner = useMemo(() => ({
    identity: [enabled, role, recipientUser, sessionUserName],
    active: true, generation: 0, refresh: createSharedMutationRefresh(),
  }), [enabled, role, recipientUser, sessionUserName])
  useEffect(() => {
    sharedReadOwner.active = true
    return () => {
      sharedReadOwner.active = false
      ++sharedReadOwner.generation
      ++sharedReadVersions.resources
      if (!sharedReadFreshness) return
      ++sharedReadVersions.cards
      ++sharedReadVersions.sessions
    }
  }, [sharedReadFreshness, sharedReadVersions, sharedReadOwner])
  const calendarScopeFeature = calendarWindowEnabled() && requestedCalendarScope !== undefined
  const calendarScope = calendarScopeFeature ? requestedCalendarScope : 'full'
  // A new date/calendar scope also needs verification, even at the same URL.
  const personalMapKey = recipientBuildingDemand
    ? recipientBuildingScope === 'none' ? undefined : JSON.stringify([recipientRouteEntry, recipientBuildingScope, calendarScope])
    : personalMap ? JSON.stringify([personalMap.key, calendarScope]) : undefined
  const personalMapEntry = useMemo(() => personalMapKey ? { key: personalMapKey } : undefined, [personalMapKey])
  const personalMapEntryRef = useRef(personalMapEntry)
  personalMapEntryRef.current = personalMapEntry
  const [initialPersonalMapEntry, setInitialPersonalMapEntry] = useState<typeof personalMapEntry>()
  const calendarScopeRef = useRef(calendarScope)
  calendarScopeRef.current = calendarScope
  const [loadedCalendarScope, setLoadedCalendarScope] = useState<string | null>(null)
  const [calendarReadError, setCalendarReadError] = useState(false)
  // Session-local, bounded display cache. Never used as an authorization snapshot.
  const calendarWindows = useRef(new Map<string, CalendarSnapshot>())
  const calendarCacheEpoch = useRef(0)
  const calendarRefreshesPending = useRef(0)
  const clearCalendarWindows = useCallback(() => {
    ++calendarCacheEpoch.current
    calendarWindows.current.clear()
  }, [])
  // Keep subscriptions alive, but remember changes instead of loading invisible data.
  // A later business route must reconcile before exposing the cached snapshot.
  const deferBusinessRefresh = useCallback(() => {
    if (!settingsOnlyRef.current) return false
    ++deferredBusinessRevision.current
    businessReadRequiredRef.current = true
    setBusinessReadRequired(true)
    clearCalendarWindows()
    return true
  }, [clearCalendarWindows])
  // App keys this store by account/read mode. Never mix partial and full snapshots.
  const [recipientReader] = useState(() => recipientUser ? createRecipientStoreReader(recipientUser) : null)
  const demandBuildings = buildingDemandEnabled(role) && !recipientReader && requestedBuildingDemand !== undefined
  const entryScreen = entryReadPlan(requestedRoute, recipientBuildingDemand && requestedRecipientBuildings?.scope === 'none'
    || role === 'leader' && requestedRoute?.desktop === false && (requestedBuildingDemand === 'landing' || requestedBuildingDemand === 'home'))
  const [completeEntryRequested, setCompleteEntryRequested] = useState(false)
  const [entrySnapshot, setEntrySnapshot] = useState<typeof entryScreen>(null)
  const entrySnapshotRef = useRef(entrySnapshot)
  entrySnapshotRef.current = entrySnapshot
  const entryPlan = !loadedOnceRef.current && !completeEntryRequested ? entryScreen : null
  const entryPlanRef = useRef(entryPlan)
  entryPlanRef.current = entryPlan
  // A -> B -> A is a new entry, even when the old request has the same plan name.
  const entryReadOwner = useMemo(() => ({ plan: entryPlan }), [entryPlan])
  const entryReadOwnerRef = useRef(entryReadOwner)
  entryReadOwnerRef.current = entryReadOwner
  const requestEntryDetails = useCallback(() => { setCompleteEntryRequested(true) }, [])
  const acquiredBuildingMode = useRef<BuildingDemand>(requestedBuildingDemand === 'landing' ? 'landing' : 'home')
  const buildingSnapshotMode = useRef<BuildingDemand>(requestedBuildingDemand === 'landing' ? 'landing' : 'home')
  // A tool's request lasts for this store: once asked, later refreshes keep that tier.
  const [toolBuildingTier, setToolBuildingTier] = useState<'map' | 'full' | null>(null)
  // 0173: a volunteer's first snapshot lands in two parts. Schedules and other non-territory
  // slices (base) let home and the mobile month view render; personal territory (buildings,
  // cards, summaries, histories) keeps loading and gates its consumers via buildingScopeReady.
  const [recipientBaseReady, setRecipientBaseReady] = useState(false)
  const recipientBaseOwner = useRef<typeof sharedReadOwner | null>(null)
  const [recipientTerritoryLoaded, setRecipientTerritoryLoaded] = useState(false)
  const [recipientNavigationPending, setRecipientNavigationPending] = useState(0)
  // Bumped on sign-out so a late first-snapshot part can never mark a later session ready.
  const recipientSnapshotSession = useRef(0)
  // 0170: display labels read outside the store follow every later successful territory refresh.
  const [labelRevision, setLabelRevision] = useState(0)
  const requestFullBuildings = useCallback(() => { setToolBuildingTier('full') }, [])
  const requestMapBuildings = useCallback(() => { setToolBuildingTier(current => current ?? 'map') }, [])
  const routeBuildingMode = demandBuildings
    && (!(requestedBuildingDemand === 'calendar' || requestedBuildingDemand === 'zone') || calendarZoneBuildingDemandEnabled())
    ? requestedBuildingDemand : 'full'
  const requestedBuildingMode = toolBuildingTier != null && buildingDemandRank[toolBuildingTier] > buildingDemandRank[routeBuildingMode]
    ? toolBuildingTier : routeBuildingMode
  const buildingMode = buildingDemandRank[acquiredBuildingMode.current] > buildingDemandRank[requestedBuildingMode]
    ? acquiredBuildingMode.current : requestedBuildingMode
  const buildingModeRef = useRef(buildingMode)
  const buildingModeGeneration = useRef(0)
  if (buildingModeRef.current !== buildingMode) ++buildingModeGeneration.current
  buildingModeRef.current = buildingMode
  const [loadedBuildingMode, setLoadedBuildingMode] = useState<BuildingDemand | null>(null)
  const [buildingReadError, setBuildingReadError] = useState(false)
  const buildingDemandRead = useRef<Promise<void> | null>(null)
  const [completeBuildingIds, setCompleteBuildingIds] = useState<Set<number>>(new Set())
  const completeBuildingIdsRef = useRef(completeBuildingIds)
  const buildingDetailReads = useRef(new Map<number, Promise<void>>())
  const scopedHistories = scopedVisitHistoryEnabled(role, Boolean(recipientReader))
  const historyRecovery = scopedHistoryRecoveryEnabled(scopedHistories)
  const queuedVisitRefresh = historyRecovery && (import.meta.env.VITE_VISIT_REALTIME_QUEUE_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
  const dedupVisitSignals = visitSignalDedupEnabled(queuedVisitRefresh)
  const visitRefreshQueue = useRef<ReturnType<typeof createVisitSignalQueue> | null>(null)
  const historyStoreActive = useRef(enabled)
  const historyCoverage = useRef(createHistoryCoverage()).current
  const historyReadsPending = useRef(0)
  const historySyncsPending = useRef(0)
  const historyReadVersion = useRef(0)
  useEffect(() => {
    historyStoreActive.current = enabled
    const buildingVersion = buildingFullReadVersion
    const historyVersion = historyReadVersion
    return () => {
      historyStoreActive.current = false
      if (demandBuildings) {
        ++buildingVersion.current
        ++historyVersion.current
      }
      if (historyRecovery) {
        visitRefreshQueue.current?.reset()
        ++buildingVersion.current
        historyCoverage.invalidate()
        ++historyVersion.current
      }
    }
  }, [historyCoverage, historyRecovery, enabled, demandBuildings])
  useEffect(() => {
    recipientReader?.resume()
    return () => recipientReader?.dispose()
  }, [recipientReader])
  const [cards, setCards] = useState<TerritoryCard[]>([])
  const [buildings, setBuildings] = useState<Building[]>([])
  // buildings는 cards transform에서 참조됨. fetchSlice가 useCallback([])이라
  // 클로저가 stale 가능 → ref로 항상 최신값 보장.
  const buildingsRef = useRef<Building[]>([])
  const realtimeVersionsRef = useRef(new Map<number, number>())
  const buildingFullReadVersion = useRef(0)
  const buildingFullReadsPending = useRef(0)
  const territoryCheckpoint = useRef(createTerritoryCheckpoint()).current
  const syncBuildingsRef = useRef<((ids: number[]) => Promise<void>) | null>(null)
  const [visitHistories, setVisitHistories] = useState<VisitHistory[]>([])
  const [serviceSessions, setServiceSessions] = useState<ServiceSession[]>([])
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([])
  const calendarEventsRef = useRef<CalendarEvent[]>([])
  const publishCalendarEvents = useCallback((events: CalendarEvent[]) => {
    calendarEventsRef.current = events
    setCalendarEvents(events)
  }, [])
  const recipientCalendarRef = useRef<CalendarEvent[] | undefined>(undefined)
  const calendarReadVersion = useRef(0)
  const calendarReadsPending = useRef(0)
  const calendarReadsIdle = useRef(Promise.resolve())
  const resourceReadsPending = useRef(0)
  const resourceReadsIdle = useRef(Promise.resolve())
  const resolveResourceReadsIdle = useRef<(() => void) | undefined>(undefined)
  const resolveCalendarReadsIdle = useRef<(() => void) | undefined>(undefined)
  const dirtyParticipantIds = useRef<Set<number> | null>(new Set())
  const participantLifecycle = useRef(0)
  useEffect(() => {
    const generation = ++participantLifecycle.current
    return () => { participantLifecycle.current = generation + 1 }
  }, [enabled, role, recipientUser])
  const calendarSnapshotComplete = useRef(false)
  const [cardBoundaries, setCardBoundaries] = useState<CardBoundary[]>([])
  const boundaryReader = useRef(createCardBoundaryReader())
  const [notices, setNotices] = useState<Notice[]>([])
  const [specialPeriods, setSpecialPeriods] = useState<SpecialPeriod[]>([])
  const [returnVisits, setReturnVisits] = useState<ReturnVisit[]>([])
  const [returnVisitLogs, setReturnVisitLogs] = useState<ReturnVisitLog[]>([])
  const returnVisitReadVersion = useRef(0)
  const [informalAssets, setInformalAssets] = useState<InformalAsset[]>([])
  const [eventInformalAssignments, setEventInformalAssignments] = useState<EventInformalAssignment[]>([])
  const informalGroupReadVersion = useRef(0)
  const recipientInformalAssignments = useMemo(() => teamInformalAssignments(calendarEvents, eventInformalAssignments), [calendarEvents, eventInformalAssignments])
  const [eventRestaurantAssignments, setEventRestaurantAssignments] = useState<EventRestaurantAssignment[]>([])
  const [informalGroups, setInformalGroups] = useState<InformalGroup[]>([])
  const [restaurantRequests, setRestaurantRequests] = useState<RestaurantRequest[]>([])
  const [globalSettings, setGlobalSettings] = useState<Record<string, string>>({})
  const globalSettingsRef = useRef<Record<string, string>>({})
  const systemReadVersion = useRef(0)
  useEffect(()=>{
    const changed=(event:Event)=>{
      const directory=parseGroupDirectory((event as CustomEvent<string>).detail)
      if(!directory)return
      const next=mergeDirectorySettings(globalSettingsRef.current,{...globalSettingsRef.current,...directorySettings(directory)})
      globalSettingsRef.current=next;setGlobalSettings(next)
    }
    window.addEventListener(GROUP_DIRECTORY_CHANGED,changed)
    return()=>window.removeEventListener(GROUP_DIRECTORY_CHANGED,changed)
  },[])
  const [loading, setLoading] = useState(true)
  /**
   * 이번 로그인에서 fetchAll 을 시작했는가.
   *
   * loading 상태만으로는 부족하다 — 로그인 화면에서 loading 을 false 로 내려
   * 두었기 때문에, 로그인한 순간(enabled false→true)부터 아래 useEffect 가
   * 돌기 전까지 한 프레임 동안 loading 이 false 다. 그 사이 본 화면이 빈
   * 데이터로 한 번 그려진다.
   */
  const fetchStartedRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [, setMissingCardLeaderAssignmentsTable] = useState(false)
  // 마지막 auto_close 호출 시각 (5분 디바운스)
  const lastAutoCloseAtRef = useRef(0)

  // ─── Phase 1: Slice 기반 fetch 아키텍처 ─────────────────────────
  // 각 slice는 도메인 단위로 묶인 테이블 + transform + setter를 캡슐화.
  // fetchSlices(['visits']) 같이 부분 호출 가능. fetchAll = 전체 slice 호출.
  //
  // Phase 5 hotfix: 거대 territory를 3개로 분할
  //   buildings   → buildings(units nested) — 무거움 (1MB+)
  //   cards       → cards(+assignments+leader_assignments) — 가벼움 (50KB)
  //   cardBoundaries → card_boundaries — 가벼움
  //
  //   visits      → visit_histories, service_sessions
  //   calendar    → calendar_events, event_card_assignments, event_card_assignment_cards
  //   resources   → informal_assets, informal_groups, event_informal_assignments, event_restaurant_assignments
  //   communication → notices
  //   returnVisits → return_visits, return_visit_logs
  //   specialPeriods → special_periods
  //   restaurantRequests → restaurant_requests
  //   system      → app_settings

  type Slice =
    | 'buildings'
    | 'cards'
    | 'cardBoundaries'
    | 'visits'
    | 'visitHistories'
    | 'serviceSessions'
    | 'calendar'
    | 'resources'
    | 'eventAssignments'
    | 'informalGroups'
    | 'communication'
    | 'returnVisits'
    | 'returnVisitDetails'
    | 'specialPeriods'
    | 'restaurantRequests'
    | 'system'

  const ALL_SLICES: Slice[] = [
    'buildings', 'cards', 'cardBoundaries', 'visits', 'calendar', 'resources',
    'communication', 'returnVisits', 'specialPeriods', 'restaurantRequests', 'system',
  ]

  // 각 slice를 독립적으로 fetch. 페이로드 크기 누적 반환.
  const publishScopedCalendar = useCallback((scope: string, events: CalendarEvent[], cacheEpoch: number) => {
    publishCalendarEvents(events)
    if ((!calendarNavigationReuseEnabled() || cacheEpoch === calendarCacheEpoch.current)
      && (scope.startsWith('window:') || scope.startsWith('service:'))) {
      calendarWindows.current.delete(scope)
      calendarWindows.current.set(scope, { events, at: Date.now() })
      if (calendarWindows.current.size > 6) calendarWindows.current.delete(calendarWindows.current.keys().next().value!)
    }
    const personalScope = parseServiceCalendarScope(scope)
    recipientCalendarRef.current = serviceCalendarReadReuseEnabled() && recipientUser && personalScope?.user === recipientUser
      ? events : undefined
    calendarSnapshotComplete.current = false
    setLoadedCalendarScope(scope)
    setCalendarReadError(false)
  }, [publishCalendarEvents, recipientUser])

  const fetchSlice = useCallback(async (slice: Slice, recovery = false, historiesRecovered = false, strictGroups = false, buildingsReady?: Promise<unknown>): Promise<number> => {
    if (sharedReadFreshness && !sharedReadOwner.active) throw new SupersededReadError('Store read disposed')
    let approxBytes = 0
    // ⚠ 운영에서는 측정하지 않는다 — 숫자 하나 얻으려고 440KB 를 통째로
    //   문자열로 바꾸는 비용이 구형 기기에서 그대로 체감된다
    const measure = (data: unknown) => {
      if (!import.meta.env.DEV) return
      try { approxBytes += JSON.stringify(data ?? null).length } catch { /* ignore */ }
    }

    switch (slice) {
      case 'buildings': {
        const readMode = buildingModeRef.current
        const readGeneration = buildingModeGeneration.current
        if (demandBuildings && buildingDemandRank[readMode] <= buildingDemandRank.home) {
          buildingSnapshotMode.current = readMode
          return 0
        }
        if (historyRecovery) historyCoverage.invalidate()
        if (queuedVisitRefresh) visitRefreshQueue.current?.reset()
        const fullVersion = ++buildingFullReadVersion.current
        if (demandBuildings) realtimeVersionsRef.current.forEach((version, id) => realtimeVersionsRef.current.set(id, version + 1))
        buildingFullReadsPending.current += 1
        try {
        const scoped = await recipientReader?.read()
        if (scoped) {
          const next = scoped.buildings.map(toBuilding)
          if (scopedHistories) {
            ++historyReadVersion.current
            const ids = new Set(next.flatMap(building => building.units.map(unit => unit.id)))
            setVisitHistories(current => current.filter(history => ids.has(history.unitId)))
          }
          buildingsRef.current = next
          setBuildings(next)
          return 0
        }
        // Phase 5 projection: 필요한 컬럼만 명시. created_at 등 메타 제외.
        // (is_forbidden은 DB 컬럼 미존재, 타입상 optional이라 제외 안전)
        // Supabase/PostgREST는 기본적으로 최대 1,000행만 반환한다.
        // 건물이 1,000개를 넘으면 새로 추가한 건물이 저장만 되고 지도에 나타나지 않으므로
        // 부모 행을 페이지 단위로 끝까지 조회한다.
        const pageSize = 1000
        const buildingRows: RawBuilding[] = []
        const buildingColumns: string = demandBuildings && readMode === 'calendar' ? CALENDAR_BUILDING_COLUMNS
          : demandBuildings && readMode === 'zone' ? ZONE_BUILDING_COLUMNS
          : demandBuildings && readMode === 'map' ? MAP_BUILDING_COLUMNS : 'id, card_id, name, address, type, lat, lng, warning, access_status, memo, is_restaurant, units_surveyed, building_access_events(id, action, visitor_name, visited_at, time_slot, memo, created_at), units(id, building_id, number, status, is_chinese, is_restaurant, usage_type, memo, regular_visits(visitor_name, registered_at))'
        buildingRows.push(...await readBuildingPages(buildingColumns, pageSize))
        measure(buildingRows)
        if (((import.meta.env.VITE_BUILDING_MOVE_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' || demandBuildings)
          && (fullVersion !== buildingFullReadVersion.current || (demandBuildings && (readGeneration !== buildingModeGeneration.current || !historyStoreActive.current)))) {
          throw new SupersededReadError('Building read superseded')
        }
        const transformedBuildings = demandBuildings && readMode === 'calendar' ? (buildingRows as RawCalendarBuilding[]).map(toCalendarBuilding)
          : demandBuildings && readMode === 'zone' ? (buildingRows as RawZoneBuilding[]).map(toZoneBuilding)
          : demandBuildings && readMode === 'map' ? (buildingRows as RawMapBuilding[]).map(toMapBuilding) : buildingRows.map(toBuilding)
        setBuildings(transformedBuildings)
        buildingsRef.current = transformedBuildings  // ref 동기 갱신 (cards transform용)
        if (demandBuildings) {
          buildingSnapshotMode.current = readMode
          const ids = new Set(readMode === 'full' ? transformedBuildings.map(building => building.id) : [])
          completeBuildingIdsRef.current = ids
          setCompleteBuildingIds(ids)
        }

        // 주의: cards transform이 buildings 의존. cards가 stale 상태라면
        // 새 buildings로 cards를 재변환해야 일관성 유지.
        // 단, 비용 절감을 위해 cards refetch는 별도 'cards' slice 호출 시에만 수행.
        // 대부분 buildings 변경 시 cards 데이터는 그대로지만 transform 결과는 약간 stale 가능.
        return approxBytes
        } finally { buildingFullReadsPending.current -= 1 }
      }

      case 'cards': {
        if (demandBuildings && buildingModeRef.current === 'landing') return 0
        const version = sharedReadFreshness ? ++sharedReadVersions.cards : null
        const assertCurrent = () => {
          if (version !== null && version !== sharedReadVersions.cards) throw new SupersededReadError('Card read superseded')
        }
        const buildingGeneration = buildingModeGeneration.current
        // 지역 목록도 여기서 받는다 — 카드의 region 값을 해석하는 재료라 늘 함께 쓰인다.
        // 표가 아직 없거나 실패하면 lib/regions 의 기본값이 그대로 남는다 (화면이 비지 않는다).
        const regionsQuery = supabase.from('territory_regions')
          .select('id, name, city, sort_order, name_zh, name_en')
          .order('sort_order')

        const scope = recipientCardScopeEnabled(role, Boolean(recipientReader)) ? recipientReader!.cardIds() : null
        const readCards = async (withLeaders: boolean) => {
          const batches = scope == null ? [null] : Array.from({ length: Math.ceil(scope.length / 100) }, (_, i) => scope.slice(i * 100, (i + 1) * 100))
          const data: RawCard[] = []
          for (const batch of batches) {
            const result = await fetchAllPages((from, to) => {
              let query = supabase.from('cards').select(cardReadProjection(role, withLeaders)).order('id')
              if (batch != null) query = query.in('id', batch)
              return query.range(from, to)
            })
            if (result.error) return { data, error: result.error }
            const rows = result.data as unknown as RawCard[]
            if (batch != null && rows.some(row => !batch.includes(row.id))) throw new Error('Unexpected recipient card')
            data.push(...rows)
          }
          if (new Set(data.map(row => row.id)).size !== data.length) throw new Error('Duplicate card response')
          return { data, error: null }
        }
        // Legacy-schema fallback keeps the exact same scope.
        const cardsQueryPromise = (async () => {
          const withLeader = await readCards(true)
          if (!withLeader.error) {
            setMissingCardLeaderAssignmentsTable(false)
            return withLeader
          }
          const message = (withLeader.error as { message?: string })?.message ?? ''
          if (message.includes('card_leader_assignments')) {
            setMissingCardLeaderAssignmentsTable(true)
            return readCards(false)
          }
          return withLeader
        })()

        // A scoped recipient already knows its card IDs, so the authoritative
        // summaries start with the cards instead of after them. Same request.
        const earlySummaries = scope != null && recipientReader?.scoped
          ? fetchCardSummaries(scope).then(value => ({ value }), (error: unknown) => ({ error }))
          : null
        // Every exit below settles the early summary request first, so a failure
        // (card error, missing or foreign card, summary mismatch) never leaves it
        // running when the caller retries. earlySummaries itself never rejects.
        const finishCards = async () => {
          const [regionsRes, cardsRes] = await Promise.all([regionsQuery, cardsQueryPromise])
          assertCurrent()
          const publishRegions = () => {
            if (!regionsRes.error && regionsRes.data) {
              setRegionsFromDatabase(regionsRes.data.map((r) => ({
                id: r.id,
                name: r.name,
                city: r.city ?? '',
                sortOrder: r.sort_order ?? 0,
                nameZh: r.name_zh ?? '',
                nameEn: r.name_en ?? '',
              })))
            }
          }
          if (!sharedReadFreshness) publishRegions()
          if (cardsRes.error) {
            throw new Error('Card data load failed', { cause: cardsRes.error })
          }
          measure(cardsRes.data)
          // Network reads may overlap, but totals must use the completed building snapshot.
          await buildingsReady
          // cards transform은 buildings 의존 — buildingsRef로 항상 최신 buildings 사용
          const transformedCards = (cardsRes.data as unknown as RawCard[]).map((raw) => toCard(raw, buildingsRef.current))
          if (recipientReader?.scoped || (demandBuildings && needsBuildingSummaries(buildingModeRef.current))) {
            recipientReader?.validateCards(transformedCards.map((card) => card.id))
            // validateCards above makes the cards equal to the scope; the size check
            // below still rejects any summary set that does not match them.
            const early = earlySummaries ? await earlySummaries : null
            if (early && 'error' in early) throw early.error
            const summaries = early ? early.value : await fetchCardSummaries(transformedCards.map((card) => card.id))
            const byId = new Map(summaries.map((card) => [card.id, card]))
            if (byId.size !== transformedCards.length) throw new Error('Missing recipient card summary')
            if (demandBuildings && buildingGeneration !== buildingModeGeneration.current) throw new SupersededReadError('Card summary superseded')
            assertCurrent()
            if (sharedReadFreshness) publishRegions()
            setCards(transformedCards.map((card) => ({ ...card, ...byId.get(card.id)! })))
          } else {
            assertCurrent()
            if (sharedReadFreshness) publishRegions()
            setCards(transformedCards)
          }
          return approxBytes
        }
        try { return await finishCards() }
        catch (failure) { await earlySummaries; throw failure }
      }

      case 'cardBoundaries': {
        const scoped = await recipientReader?.read()
        if (scoped) {
          setCardBoundaries(scoped.boundaries.map(toCardBoundary).filter((row): row is CardBoundary => row != null))
          return 0
        }
        const rows = await boundaryReader.current(recovery, measure)
        if (rows) setCardBoundaries(rows.map(toCardBoundary).filter(Boolean) as CardBoundary[])
        return approxBytes
      }

      case 'serviceSessions':
      case 'visitHistories':
      case 'visits': {
        const sessionsOnly = slice === 'serviceSessions'
        const historiesOnly = slice === 'visitHistories'
        // visits and serviceSessions share one snapshot, not two independent owners.
        const sessionVersion = sharedReadFreshness && !historiesOnly ? ++sharedReadVersions.sessions : null
        const deferHistories = demandBuildings && buildingModeRef.current === 'landing'
        const coverageRead = historyRecovery && !sessionsOnly && !historiesRecovered
          ? historyCoverage.begin(historyScope(buildingsRef.current)) : null
        if (historyRecovery && !sessionsOnly) ++historyReadsPending.current
        try {
          const historyVersion = (scopedHistories || demandBuildings) && !sessionsOnly ? ++historyReadVersion.current : null
          // Recompute the cutoff per read, including foreground recovery after midnight.
          const sessionScope = recentSessionScope(role, sessionUserName)
          // Phase 5 projection + 기간 필터
          // visit_histories: 최근 12개월만 (이전 데이터는 별도 통계 RPC 필요 시)
          const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()
          // ⚠ 통계가 이 데이터로 계산된다 — 한 페이지(1,000행)에서 잘리면
          //   숫자가 조용히 줄어든다. 반드시 끝까지 받는다.
          //   (예전에는 봉사 세션을 100개만 받아 누적 시간이 절반만 나왔다)
          const [visitsRes, sessionsRes] = await Promise.all([
            sessionsOnly || historiesRecovered || deferHistories ? Promise.resolve({ data: [], error: null })
              : scopedHistories ? readScopedVisitHistories(buildingsRef.current.flatMap(building => building.units.map(unit => unit.id)), oneYearAgo)
                .then(data => ({ data, error: null }))
              : fetchAllPages((from, to) => supabase
              .from('visit_histories')
              .select(VISIT_HISTORY_COLUMNS)
              .is('invalidated_at', null)
              .gte('created_at', oneYearAgo)
              .order('created_at', { ascending: false })
              .range(from, to)),
            historiesOnly ? Promise.resolve({ data: [], error: null }) : fetchAllPages((from, to) => {
              let query = supabase
              .from('service_sessions')
              .select('id, user_name, role, calendar_event_id, started_at, ended_at, service_date, time_slot, status, primary_card_id, assigned_card_id, assignment_id, source, memo, created_at')
              if (sessionScope) {
                query = query.eq('user_name', sessionScope.userName).gte('service_date', sessionScope.since)
              } else if ((import.meta.env.VITE_PERSONAL_SESSIONS_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
                && role === 'user' && recipientReader && recipientUser) {
                query = query.eq('user_name', recipientUser)
              }
              query = query.order('started_at', { ascending: false })
              if (sessionScope) query = query.order('id')
              return query.range(from, to)
            }),
          ])

          if (sessionVersion !== null && sessionVersion !== sharedReadVersions.sessions) {
            throw new SupersededReadError('Service session read superseded')
          }
          if (visitsRes.error) {
            throw new Error('Visit data load failed', { cause: visitsRes.error })
          }
          // A post-save read failure must preserve the previous snapshot and surface.
          if ((sharedReadFailureGuard || sessionsOnly || sessionScope
            || (recipientReader && personalMapRetentionEnabled())) && sessionsRes.error) {
            throw new Error('Service session data load failed', { cause: sessionsRes.error })
          }

          measure(visitsRes.data)
          measure(sessionsRes.data)

          if (historyVersion !== null && historyVersion !== historyReadVersion.current) {
            throw new SupersededReadError('Visit history read superseded')
          }

          if (sessionsOnly) {
            // Starting/ending a session does not change visit histories.
          } else if (historiesRecovered) {
            if (historyRecovery && (!historyCoverage.canReuse(historyScope(buildingsRef.current)) || historySyncsPending.current)) {
              throw new SupersededReadError('History coverage changed during recovery')
            }
            // Match the full/targeted SQL created_at >= cutoff contract (NULL is excluded).
            setVisitHistories((current) => current.filter((history) =>
              history.createdAt != null && Date.parse(history.createdAt) >= Date.parse(oneYearAgo)))
          } else {
            setVisitHistories((visitsRes.data as RawVisitHistory[]).map(toVisitHistory))
            if (coverageRead) {
              if (historySyncsPending.current) historyCoverage.invalidate()
              else historyCoverage.commit(coverageRead, historyScope(buildingsRef.current))
            }
          }
          if (!historiesOnly) setServiceSessions(sessionsRes.error
            ? []
            : (sessionsRes.data as RawServiceSession[]).map(toServiceSession))

          if (sessionsRes.error) {
            console.warn('봉사 세션 로드 실패.', sessionsRes.error)
          }
          return approxBytes
        } catch (error) {
          // An authoritative save may supersede a read without damaging an already
          // complete snapshot. Scope changes and failed syncs invalidate it separately.
          if (historyRecovery && !sessionsOnly && !(error instanceof SupersededReadError)) historyCoverage.invalidate()
          throw error
        } finally {
          if (historyRecovery && !sessionsOnly) --historyReadsPending.current
        }
      }

      case 'calendar': {
        setCalendarReadError(false)
        const version = ++calendarReadVersion.current
        const cacheEpoch = calendarCacheEpoch.current
        const scope = calendarScopeRef.current
        if (calendarReadsPending.current++ === 0) {
          calendarReadsIdle.current = new Promise(resolve => { resolveCalendarReadsIdle.current = resolve })
        }
        try {
        if (scope !== 'full') {
          const events = await withLoadDeadline(readScopedCalendar(scope), 45_000, 'calendar-window')
          measure(events)
          if ((settingsDemand || entryDemand) && !sharedReadOwner.active) throw new SupersededReadError('Deferred calendar owner disposed')
          if (scope !== calendarScopeRef.current || version !== calendarReadVersion.current) throw new SupersededReadError('Calendar scope superseded')
          // Only this fresh service read covers every personal assignment (past/future),
          // including linked cards. A month window or cached screen cannot prove scope.
          publishScopedCalendar(scope, events, cacheEpoch)
          return approxBytes
        }
        const calendarParts = Promise.all([
          // 1,000개를 넘으면 조용히 잘리므로 끝까지 받는다 (현재 일정 700개 근처)
          fetchAllPages((from, to) => supabase.from('calendar_events')
            .select(CALENDAR_EVENT_COLUMNS)
            .order('event_date').order('time').range(from, to)),
          fetchAllPages((from, to) => supabase.from('event_card_assignments').select('*').order('id').range(from, to)),
          fetchAllPages((from, to) => supabase.from('event_card_assignment_cards').select('*').order('id').range(from, to)),
        ])
        const [eventsRes, eventCardAssignmentsRes, eventAssignmentCardsRes] = await (calendarScopeFeature ? withLoadDeadline(calendarParts, 45_000, 'calendar-full') : calendarParts)
        if ((settingsDemand || entryDemand) && !sharedReadOwner.active) throw new SupersededReadError('Deferred calendar owner disposed')

        if (eventsRes.error) {
          throw new Error('Calendar data load failed', { cause: eventsRes.error })
        }
        if ((sharedReadFailureGuard || recipientReader || calendarScopeFeature) && (eventCardAssignmentsRes.error || eventAssignmentCardsRes.error)) {
          throw new Error('Recipient calendar assignments load failed', { cause: eventCardAssignmentsRes.error || eventAssignmentCardsRes.error })
        }

        measure(eventsRes.data)
        measure(eventCardAssignmentsRes.data)
        measure(eventAssignmentCardsRes.data)

        const base = eventCardAssignmentsRes.error
          ? []
          : (eventCardAssignmentsRes.data as RawEventCardAssignment[]).map(toEventCardAssignment)
        const merged = eventAssignmentCardsRes.error
          ? base
          : mergeEventCardAssignments(base, eventAssignmentCardsRes.data as RawEventCardAssignmentCard[])
        const transformedEvents = (eventsRes.data as unknown as RawCalendarEvent[]).map((event) =>
          toCalendarEvent(event, merged.filter((a) => a.eventId === event.id)),
        )
        if ((entryDemand || calendarScopeFeature || (import.meta.env.VITE_CALENDAR_EVENT_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true')
          && (version !== calendarReadVersion.current || scope !== calendarScopeRef.current)) {
          throw new SupersededReadError('Calendar read superseded')
        }
        publishCalendarEvents(transformedEvents)
        if (calendarScopeFeature && calendarCachedScreenEnabled() && cacheEpoch === calendarCacheEpoch.current
          && !eventCardAssignmentsRes.error && !eventAssignmentCardsRes.error) {
          calendarWindows.current.delete(scope)
          calendarWindows.current.set(scope, { events: transformedEvents, at: Date.now() })
          if (calendarWindows.current.size > 6) calendarWindows.current.delete(calendarWindows.current.keys().next().value!)
        }
        recipientCalendarRef.current = transformedEvents
        calendarSnapshotComplete.current = !eventCardAssignmentsRes.error && !eventAssignmentCardsRes.error
        setLoadedCalendarScope(scope)
        setCalendarReadError(false)

        if (eventCardAssignmentsRes.error) {
          console.warn('일정별 카드 배정 로드 실패.', eventCardAssignmentsRes.error)
        }
        if (eventAssignmentCardsRes.error) {
          console.warn('다중 카드 배정 로드 실패.', eventAssignmentCardsRes.error)
        }
        return approxBytes
        } catch (error) {
          if (!(error instanceof SupersededReadError) && scope === calendarScopeRef.current && version === calendarReadVersion.current) setCalendarReadError(true)
          throw error
        } finally {
          if (--calendarReadsPending.current === 0) resolveCalendarReadsIdle.current?.()
        }
      }

      case 'resources': {
        const version = resourceFreshness ? ++sharedReadVersions.resources : null
        if (++resourceReadsPending.current === 1) {
          resourceReadsIdle.current = new Promise(resolve => { resolveResourceReadsIdle.current = resolve })
        }
        try {
        const groupVersion = ++informalGroupReadVersion.current
        const [informalAssetsRes, eventInformalRes, eventRestaurantRes, informalGroupsRes] = await Promise.all([
          supabase.from('informal_assets').select('*').eq('archived', false).order('created_at', { ascending: false }),
          supabase.from('event_informal_assignments').select('*'),
          supabase.from('event_restaurant_assignments').select('*'),
          supabase.from('informal_groups').select('*').order('position').order('created_at'),
        ])

        if (version !== null && (!sharedReadOwner.active || version !== sharedReadVersions.resources)) throw new SupersededReadError('Resource read superseded')
        // Publish this related snapshot only after every required read succeeds.
        const resourceError = informalAssetsRes.error || eventInformalRes.error || eventRestaurantRes.error || informalGroupsRes.error
        if ((sharedReadFailureGuard || (recipientReader && personalMapRetentionEnabled())) && resourceError) throw new Error('Resource data load failed', { cause: resourceError })
        measure(informalAssetsRes.data)
        measure(eventInformalRes.data)
        measure(eventRestaurantRes.data)
        measure(informalGroupsRes.data)

        setInformalAssets(informalAssetsRes.error ? [] : (informalAssetsRes.data as RawInformalAsset[]).map(toInformalAsset))
        setEventInformalAssignments(eventInformalRes.error ? [] : (eventInformalRes.data as RawEventInformalAssignment[]).map(toEventInformalAssignment))
        setEventRestaurantAssignments(eventRestaurantRes.error ? [] : (eventRestaurantRes.data as RawEventRestaurantAssignment[]).map(toEventRestaurantAssignment))
        if (groupVersion === informalGroupReadVersion.current) {
          if (!informalGroupsRes.error) setInformalGroups((informalGroupsRes.data as RawInformalGroup[]).map(toInformalGroup))
          else if (!strictGroups && import.meta.env.VITE_DEMO_MODE !== 'true') setInformalGroups([])
        }
        if (informalGroupsRes.error && (strictGroups || import.meta.env.VITE_DEMO_MODE === 'true')) {
          throw new Error('Informal groups load failed', { cause: informalGroupsRes.error })
        }

        if (informalAssetsRes.error || eventInformalRes.error || eventRestaurantRes.error || informalGroupsRes.error) {
          console.warn('v2 신 배정 모델 일부 미적용 — supabase/v2_assignment_model.sql 실행 필요')
        }
        return approxBytes
        } finally {
          if (--resourceReadsPending.current === 0) resolveResourceReadsIdle.current?.()
        }
      }

      case 'eventAssignments': {
        // A snapshot started before subscription readiness cannot repair its gap.
        // Wait for full resource readers, then fetch only the two assignment lists.
        await withLoadDeadline((async () => {
          while (resourceReadsPending.current) await resourceReadsIdle.current
        })())
        if (!sharedReadOwner.active) throw new SupersededReadError('Assignment connection owner disposed')
        if (deferBusinessRefresh()) return 0
        const version = ++sharedReadVersions.resources
        const [informal, restaurant] = await withLoadDeadline(Promise.all([
          supabase.from('event_informal_assignments').select('*'),
          supabase.from('event_restaurant_assignments').select('*'),
        ]))
        if (!sharedReadOwner.active || version !== sharedReadVersions.resources) throw new SupersededReadError('Assignment read superseded')
        if (informal.error || restaurant.error) throw new Error('Assignment data load failed', { cause: informal.error || restaurant.error })
        measure(informal.data)
        measure(restaurant.data)
        setEventInformalAssignments((informal.data as RawEventInformalAssignment[]).map(toEventInformalAssignment))
        setEventRestaurantAssignments((restaurant.data as RawEventRestaurantAssignment[]).map(toEventRestaurantAssignment))
        return approxBytes
      }

      case 'informalGroups': {
        const version = ++informalGroupReadVersion.current
        const res = await supabase.from('informal_groups').select('*').order('position').order('created_at')
        if (version !== informalGroupReadVersion.current) return 0
        if (res.error) throw new Error('Informal groups load failed', { cause: res.error })
        measure(res.data)
        setInformalGroups((res.data as RawInformalGroup[]).map(toInformalGroup))
        return approxBytes
      }

      case 'communication': {
        // The retired notice UI has no consumers; bell/maintenance alerts are separate.
        if ((import.meta.env.VITE_LEGACY_NOTICES_SKIP_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true') return 0
        const noticesRes = await supabase.from('notices').select('*').order('created_at', { ascending: false }).limit(50)
        if (sharedReadFailureGuard && noticesRes.error) throw new Error('Notice data load failed', { cause: noticesRes.error })
        measure(noticesRes.data)
        setNotices(noticesRes.error ? [] : (noticesRes.data as RawNotice[]).map(toNotice))
        return approxBytes
      }

      case 'returnVisits':
      case 'returnVisitDetails': {
        // Both slices own the same snapshots; a late pre-save read must not win.
        const version = ++returnVisitReadVersion.current
        const [returnVisitsRes, returnVisitLogsRes] = await Promise.all([
          supabase.from('return_visits').select('*').is('ended_at', null).order('created_at', { ascending: false }),
          lazyReturnVisitLogsEnabled()
            ? fetchAllPages((from, to) => supabase.from('return_visit_logs')
              .select('id,return_visit_id,visited_at').is('invalidated_at', null)
              .order('visited_at', { ascending: false }).order('id', { ascending: false }).range(from, to))
            : supabase.from('return_visit_logs').select('*').is('invalidated_at', null).order('visited_at', { ascending: false }),
        ])

        measure(returnVisitsRes.data)
        measure(returnVisitLogsRes.data)

        if (version !== returnVisitReadVersion.current) return approxBytes

        // Do not erase either snapshot when a post-save refresh fails.
        if (returnVisitsRes.error || returnVisitLogsRes.error) {
          throw new Error('Return visit data load failed')
        }

        setReturnVisits(returnVisitsRes.error ? [] : (returnVisitsRes.data as {
          id: number; unit_id: number; building_id: number; display_name: string;
          nickname: string | null; address: string; unit_number: string; assigned_user_name: string;
          created_by: string; last_visited_at: string | null; last_result: string | null; created_at: string;
          ended_at: string | null; ended_by_name: string | null; end_reason: string | null;
        }[]).map((r) => ({
          id: r.id,
          unitId: r.unit_id,
          buildingId: r.building_id,
          displayName: r.display_name,
          nickname: r.nickname ?? '',
          address: r.address ?? '',
          unitNumber: r.unit_number ?? '',
          assignedUserName: r.assigned_user_name ?? '',
          createdBy: r.created_by ?? '',
          lastVisitedAt: r.last_visited_at ?? null,
          lastResult: (r.last_result as '만남' | '부재' | null) ?? null,
          createdAt: r.created_at,
          endedAt: r.ended_at ?? null,
          endedByName: r.ended_by_name ?? '',
          endReason: (r.end_reason as import('../types').ReturnVisitEndReason | null) ?? null,
        })))
        setReturnVisitLogs(returnVisitLogsRes.error ? [] : (returnVisitLogsRes.data as {
          id: number; return_visit_id: number; visited_at: string;
          result: string | null; memo: string | null; created_by: string;
        }[]).map((r) => ({
          id: r.id,
          returnVisitId: r.return_visit_id,
          visitedAt: r.visited_at,
          result: (r.result as '만남' | '부재' | null) ?? null,
          memo: r.memo ?? '',
          createdBy: r.created_by ?? '',
        })))
        return approxBytes
      }

      case 'specialPeriods': {
        const periodsRes = await supabase.from('special_periods').select('*').order('start_date')
        if (sharedReadFailureGuard && periodsRes.error) throw new Error('Special period data load failed', { cause: periodsRes.error })
        measure(periodsRes.data)
        setSpecialPeriods(periodsRes.error ? [] : (periodsRes.data as { id: number; label: string; start_date: string; end_date: string; color: string; has_invitation?: boolean }[]).map((r) => ({
          id: r.id, label: r.label, startDate: r.start_date, endDate: r.end_date, color: r.color, hasInvitation: r.has_invitation ?? false,
        })))
        return approxBytes
      }

      case 'restaurantRequests': {
        const res = await supabase.from('restaurant_requests').select('*')
          .eq('status', 'pending').order('requested_at', { ascending: false })
        if (res.error) throw new Error('Restaurant requests load failed', { cause: res.error })
        measure(res.data)
        setRestaurantRequests((res.data as RawRestaurantRequest[]).map(toRestaurantRequest))
        return approxBytes
      }

      case 'system': {
        const version = ++systemReadVersion.current
        const settingsRes = await supabase.from('app_settings').select('*')
        if ((settingsDemand || entryDemand) && (!sharedReadOwner.active || version !== systemReadVersion.current)) {
          throw new SupersededReadError('Settings read superseded')
        }
        if (sharedReadFailureGuard && settingsRes.error) throw new Error('Settings data load failed', { cause: settingsRes.error })
        measure(settingsRes.data)
        const nextGlobalSettings = mergeDirectorySettings(globalSettingsRef.current,settingsRes.error ? {} : Object.fromEntries((settingsRes.data as { key: string; value: string }[]).map((r) => [r.key, r.value])))
        applyCongregationSettings(nextGlobalSettings)
        globalSettingsRef.current = nextGlobalSettings
        setGlobalSettings(nextGlobalSettings)
        return approxBytes
      }
    }
  }, [recipientReader, recipientUser, role, calendarScopeFeature, sessionUserName, scopedHistories, publishCalendarEvents, publishScopedCalendar, historyRecovery, historyCoverage, queuedVisitRefresh, demandBuildings, sharedReadFreshness, resourceFreshness, sharedReadVersions, sharedReadOwner, sharedReadFailureGuard, settingsDemand, entryDemand, deferBusinessRefresh])

  type NavigationCalendarProof = { scope: string; epoch: number; version: number }
  const calendarNavigationRequest = useRef(0)
  const readNavigationCalendar = useCallback(async (scope: string, request: number): Promise<NavigationCalendarProof | null> => {
    const epoch = calendarCacheEpoch.current
    const version = calendarReadVersion.current
    const generation = sharedReadOwner.generation
    if (!sharedReadOwner.active || scope === 'full') return null
    try {
      const events = await withLoadDeadline(readScopedCalendar(scope), 45_000, 'calendar-window')
      // This read may overlap territory work, never replace an in-flight calendar
      // owner or publish across a save, cancellation, account change or new route.
      if (!sharedReadOwner.active || generation !== sharedReadOwner.generation
        || request !== calendarNavigationRequest.current
        || epoch !== calendarCacheEpoch.current || scope !== calendarScopeRef.current
        || version !== calendarReadVersion.current || calendarReadsPending.current > 0) return null
      const publishedVersion = ++calendarReadVersion.current
      publishScopedCalendar(scope, events, epoch)
      return { scope, epoch, version: publishedVersion }
    } catch {
      // The serialized read remains the recovery path, with its existing error UI.
      return null
    }
  }, [publishScopedCalendar, sharedReadOwner])

  // 공개 API: 특정 slice만 fetch. 측정 자동 기록.
  // Slice 의존성: cards transform이 buildings 의존 → buildings 먼저 완료해야 함.
  const recoveryReads = useRef(new Map<Slice, { promise: Promise<number>; delta: boolean; historiesRecovered?: boolean }>()).current
  const recipientQueue = useRef<Promise<void>>(Promise.resolve())
  const recipientTerritoryReady = useRef(false)
  const fetchSlices = useCallback((
    slices: Slice[],
    options?: { triggeredBy?: string; strictGroups?: boolean; updatedEventIds?: number[];
      navigationScope?: string; navigationRequest?: number; navigationRead?: Promise<NavigationCalendarProof | null>;
      entryPlan?: 'calendar' | 'service' },
  ): Promise<void> => {
    if (options?.triggeredBy?.startsWith('realtime:') && deferBusinessRefresh()) return Promise.resolve()
    // All callers of readiness recovery must reconcile non-card assignments too.
    if (options?.triggeredBy === 'realtime:calendar-ready' && slices.includes('calendar')
      && !slices.includes('resources') && !slices.includes('eventAssignments')) {
      slices = [...slices, 'eventAssignments']
    }
    // Navigation can reuse recently read months; writes/recovery/manual refresh
    // invalidate every month, including those not currently visible.
    const invalidatesCalendar = options?.triggeredBy !== 'navigation:calendar'
      && (slices.includes('calendar') || (calendarNavigationReuseEnabled() && slices.includes('resources')))
    if (invalidatesCalendar) clearCalendarWindows()
    const trackRefresh = invalidatesCalendar && calendarNavigationReuseEnabled()
    if (trackRefresh) ++calendarRefreshesPending.current
    const navigationTerritory = Boolean(recipientReader && options?.navigationScope)
    let navigationTerritoryVerified = false
    if (navigationTerritory) setRecipientNavigationPending(count => count + 1)
    // The first snapshot is not newer than a label read it raced with; later
    // refreshes (pull, foreground, recovery, writes) are, even when a light tier
    // skipped the buildings/cards bodies. A failed refresh keeps the old labels.
    const refreshesLabels = loadedOnceRef.current && slices.some(slice => slice === 'buildings' || slice === 'cards')
    const track = (promise: Promise<void>) => {
      if (navigationTerritory) {
        const complete = (failed: boolean) => {
          if (!sharedReadOwner.active) return
          setRecipientNavigationPending(count => count - 1)
          if (failed || navigationTerritoryVerified) setBuildingReadError(failed)
        }
        void promise.then(() => complete(false), () => complete(true))
      }
      if (refreshesLabels) void promise.then(() => setLabelRevision(value => value + 1), () => {})
      if (trackRefresh) {
        const done = () => { --calendarRefreshesPending.current }
        void promise.then(done, done)
      }
      return promise
    }
    if (recipientReader && options?.entryPlan !== 'calendar' && !(settingsDemand && slices.every(slice => slice === 'system'))) {
      const independent = options?.entryPlan === 'service'
        ? slices.filter(slice => ['resources', 'serviceSessions', 'returnVisits', 'system'].includes(slice)) : []
      const work = async () => {
        if (options?.triggeredBy === 'realtime:calendar-ready') {
          while (calendarReadsPending.current) await calendarReadsIdle.current
          if (!sharedReadOwner.active) throw new SupersededReadError('Calendar connection owner disposed')
          if (deferBusinessRefresh()) return
        }
        if (options?.navigationScope && (!sharedReadOwner.active || options.navigationScope !== calendarScopeRef.current
          || options.navigationRequest !== calendarNavigationRequest.current)) return
        if (options?.triggeredBy === 'navigation:personal-map' && !sharedReadOwner.active) return
        // 0173: the session this snapshot belongs to, taken before the first await.
        const session = recipientSnapshotSession.current
        const refreshTerritory = slices.some((slice) => ['calendar', 'resources', 'returnVisits', 'buildings', 'cards', 'cardBoundaries'].includes(slice))
        const canKeepTerritory = calendarTerritoryRefreshEnabled() && recipientTerritoryReady.current && loadedOnceRef.current
          && recipientReader.scoped && slices.length === 1 && slices[0] === 'calendar'
          && options?.triggeredBy === 'realtime:calendar'
        if (refreshTerritory) recipientTerritoryReady.current = false
        const reuseMapVerification = recipientMapVerifyReuse && options?.triggeredBy === 'navigation:personal-map'
        // Recovery has its own watermark. A new snapshot needs one only after
        // scope verification, immediately before reading the building bodies.
        let baseline = !reuseMapVerification && slices.includes('visits')
          ? await fetchTerritoryClock().catch(() => null) : null
        const requested = new Set(slices.filter(slice => !independent.includes(slice)))
        // A bounded home calendar cannot authorize personal territory. On the
        // first snapshot its independent discovery need not wait for that read.
        const parallelInitial = !recipientBuildingDemand && import.meta.env.VITE_RECIPIENT_INITIAL_PARALLEL_ENABLED === 'true'
          && !loadedOnceRef.current && calendarScopeFeature && calendarScopeRef.current.startsWith('window:')
          && (options?.triggeredBy === 'fetchAll' || options?.triggeredBy === 'initial:calendar-scope-retry')
          && ['calendar', 'buildings', 'cards', 'visits'].every(slice => requested.has(slice as Slice))
        if (parallelInitial) {
          if (import.meta.env.VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED === 'true') recipientReader.refresh(undefined, baseline)
          else recipientReader.refresh(undefined)
          const buildingsRead = fetchSlice('buildings')
          const afterBuildings = new Set<Slice>(['cards', 'visits', 'visitHistories'])
          const reads = [...requested].map(slice => slice === 'buildings' ? buildingsRead
            : afterBuildings.has(slice) ? buildingsRead.then(() => fetchSlice(slice, false, false, options?.strictGroups))
              : fetchSlice(slice, false, false, options?.strictGroups))
          const territorySlices = new Set<Slice>(['buildings', 'cardBoundaries', ...afterBuildings])
          const baseReads = [...requested].flatMap((slice, index) => territorySlices.has(slice) ? [] : [reads[index]])
          void Promise.all(baseReads).then(() => {
            // This path runs only for the first snapshot; ignore a part from an earlier session.
            if (session === recipientSnapshotSession.current && sharedReadOwner.active) {
              recipientBaseOwner.current = sharedReadOwner
              setRecipientBaseReady(true)
            }
          }, () => {})
          try {
            await readSnapshotParts(reads)
          } catch (error) {
            // A retry must not race unfinished writes from this failed snapshot.
            await Promise.allSettled(reads)
            throw error
          }
          if (baseline) {
            territoryCheckpoint.baseline = baseline
            territoryCheckpoint.cards.clear()
            territoryCheckpoint.applied.clear()
          }
          recipientTerritoryReady.current = true
          return
        }
        // Reuse only this operation's complete calendar; stale state could retain revoked cards.
        let freshCalendar: CalendarEvent[] | undefined
        let freshEventIds: number[] | undefined
        if (requested.has('calendar')) {
          const previous = calendarEventsRef.current
          const navigation = await options?.navigationRead
          if (options?.navigationScope && (!sharedReadOwner.active || options.navigationScope !== calendarScopeRef.current
            || options.navigationRequest !== calendarNavigationRequest.current)) return
          const canReuseNavigation = navigation && navigation.scope === calendarScopeRef.current
            && navigation.epoch === calendarCacheEpoch.current && navigation.version === calendarReadVersion.current
            && sharedReadOwner.active && calendarReadsPending.current === 0
          if (!canReuseNavigation) await fetchSlice('calendar')
          freshCalendar = recipientCalendarRef.current
          if (reuseMapVerification && parseServiceCalendarScope(calendarScopeRef.current)?.user === recipientUser) {
            // Only the successful read above, never the display/month cache, is
            // complete enough to prove every personal assignment and revocation.
            freshCalendar = calendarEventsRef.current
          }
          if (import.meta.env.VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED === 'true') {
            freshEventIds = calendarEventsRef.current.map(event => event.id)
          }
          requested.delete('calendar')
          if (canKeepTerritory && onlyCalendarPresentationChanged(previous, calendarEventsRef.current, options?.updatedEventIds)) {
            recipientTerritoryReady.current = true
            return
          }
        }
        if (recipientBuildingDemand) {
          // Metadata is complete independently of detailed places. URL IDs only
          // narrow server-verified assignments; they never grant another card.
          if (refreshTerritory || !recipientReader.scoped) await recipientReader.discover(freshCalendar, freshEventIds)
          if (recipientBuildingScopeRef.current === 'none') {
            for (const slice of ['buildings', 'cardBoundaries', 'visitHistories'] as const) requested.delete(slice)
            if (requested.delete('visits')) requested.add('serviceSessions')
            if (refreshTerritory) requested.add('cards')
            await readSnapshotParts([...requested].map(slice => fetchSlice(slice, false, false, options?.strictGroups)))
            if (!sharedReadOwner.active || session !== recipientSnapshotSession.current) throw new SupersededReadError('Recipient metadata disposed')
            recipientBaseOwner.current = sharedReadOwner
            setRecipientBaseReady(true)
            // Writes/realtime invalidate the cached detail proof, not trigger an
            // eager download while no place consumer is open.
            if (!options?.triggeredBy?.startsWith('navigation:')) {
              historyCoverage.invalidate()
              territoryCheckpoint.baseline = null
            }
            return
          }
          recipientReader.setDetailTarget(recipientBuildingScopeRef.current)
        }
        // Reassignment can add/remove units even when no visit was written.
        if (scopedHistories && refreshTerritory && !requested.has('visits')) requested.add('visitHistories')
        if (refreshTerritory) for (const slice of ['buildings', 'cards', 'cardBoundaries'] as const) requested.add(slice)
        const recovery = options?.triggeredBy === 'foreground' || options?.triggeredBy?.startsWith('realtime:')
          || ((personalMapRetentionEnabled() || recipientBuildingDemand) && options?.triggeredBy === 'navigation:personal-map')
        const navigationRecovery = (import.meta.env.VITE_CALENDAR_NAVIGATION_RECOVERY_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && historyRecovery
          && options?.triggeredBy === 'navigation:calendar'
        if (refreshTerritory && (recovery || navigationRecovery) && import.meta.env.VITE_TERRITORY_REALTIME_ENABLED === 'true'
          && territoryCheckpoint.baseline && syncBuildingsRef.current) {
          try {
            const ids = freshEventIds === undefined ? await recipientReader.unchangedScope(freshCalendar)
              : await recipientReader.unchangedScope(freshCalendar, freshEventIds)
            if (ids != null) {
              const completeBefore = historyRecovery && !historyReadsPending.current && !historySyncsPending.current
                && historyCoverage.canReuse(historyScope(buildingsRef.current))
              // Boundaries use the verified card scope, not building changes. Keep
              // fallback behind both reads so a late recovery cannot overwrite it.
              const results = await Promise.allSettled([
                recoverRecipientBuildings(ids, buildingsRef.current.map((b) => b.id), territoryCheckpoint, syncBuildingsRef.current),
                requested.has('cardBoundaries') ? readRecipientBoundaries(ids) : Promise.resolve(null),
              ])
              for (const result of results) if (result.status === 'rejected') throw result.reason
              if (results[1].status === 'fulfilled' && results[1].value !== null) setCardBoundaries(results[1].value)
              requested.delete('buildings')
              requested.delete('cardBoundaries')
              const reuseHistories = completeBefore && !historyReadsPending.current && !historySyncsPending.current
                && historyCoverage.canReuse(historyScope(buildingsRef.current))
              await Promise.all([...requested].map((slice) => fetchSlice(slice, false, reuseHistories, options?.strictGroups)))
              recipientTerritoryReady.current = true
              navigationTerritoryVerified = true
              return
            }
          } catch {
            if (historyRecovery) historyCoverage.invalidate()
            // Scope/metadata/delta failures fall back to a fresh scoped snapshot, never all buildings.
          }
        }
        // 0173: on the first snapshot (e.g. a 나의 봉사 start, whose discovery reuses the
        // service calendar above) the non-territory slices need not wait behind personal
        // territory. Start them now; their completion lets the volunteer screen open.
        const earlyBase: Promise<number>[] = []
        if (!loadedOnceRef.current && (options?.triggeredBy === 'fetchAll' || options?.triggeredBy === 'initial:calendar-scope-retry')) {
          const territorySlices = new Set<Slice>(['buildings', 'cards', 'cardBoundaries', 'visits', 'visitHistories'])
          for (const slice of [...requested].filter(slice => !territorySlices.has(slice))) {
            requested.delete(slice)
            earlyBase.push(fetchSlice(slice, false, false, options?.strictGroups))
          }
          void Promise.all(earlyBase).then(() => {
            if (session === recipientSnapshotSession.current && sharedReadOwner.active) {
              recipientBaseOwner.current = sharedReadOwner
              setRecipientBaseReady(true)
            }
          }, () => {})
        }
        // Every read this snapshot starts; a failure waits for all of them before surfacing.
        const started: Promise<number>[] = [...earlyBase]
        try {
          // Calendar changes include unassignment/cancellation, not only newly granted cards.
          if (refreshTerritory) {
            if (reuseMapVerification && slices.includes('visits')) baseline = await fetchTerritoryClock().catch(() => null)
            recipientReader.refresh(freshCalendar)
            const buildingsRead = fetchSlice('buildings')
            started.push(buildingsRead)
            await buildingsRead
            requested.delete('buildings')
          }
          const rest = [...requested].map((slice) => fetchSlice(slice, false, false, options?.strictGroups))
          started.push(...rest)
          await Promise.all([...earlyBase, ...rest])
        } catch (error) {
          // A retry must not race unfinished writes from this failed snapshot.
          await Promise.allSettled(started)
          throw error
        }
        if (baseline && slices.includes('buildings')) {
          territoryCheckpoint.baseline = baseline
          territoryCheckpoint.cards.clear()
          territoryCheckpoint.applied.clear()
        }
        if (refreshTerritory) recipientTerritoryReady.current = true
        navigationTerritoryVerified = true
      }
      const next = recipientQueue.current.catch(() => {}).then(async () => {
        // Join every started read on failure too; a retry must not race an old resource reply.
        if (independent.length) await readSnapshotParts([work().then(() => 0), ...independent.map(slice => fetchSlice(slice))])
        else await work()
      })
      recipientQueue.current = next
      territoryCheckpoint.snapshot = next
      const clear = () => { if (territoryCheckpoint.snapshot === next) territoryCheckpoint.snapshot = null }
      void next.then(clear, clear)
      return track(next)
    }
    // Only recovery callers share reads. A post-mutation refresh must not join a
    // query that started before the write and could return an older snapshot.
    const recovery = options?.triggeredBy === 'foreground' || options?.triggeredBy?.startsWith('realtime:')
    const share = !options?.strictGroups && (options?.triggeredBy === 'fetchAll' || recovery)
    let reusedTerritoryRead = false
    let historiesRecovered = false
    const read = (slice: Slice) => {
      if (slice === 'eventAssignments') return fetchSlice(slice)
      if (slice === 'calendar' && options?.triggeredBy === 'realtime:calendar-ready') {
        // A pre-subscription snapshot cannot repair changes missed while joining.
        // Settle it first, then read again; never reuse its response as recovery.
        return (async () => {
          while (calendarReadsPending.current) await calendarReadsIdle.current
          if (!sharedReadOwner.active) throw new SupersededReadError('Calendar connection owner disposed')
          if (deferBusinessRefresh()) return 0
          return fetchSlice(slice)
        })()
      }
      if (!share) return fetchSlice(slice, slice === 'cardBoundaries' && options?.triggeredBy === 'mutation:cardBoundaries', false, options?.strictGroups)
      const existing = recoveryReads.get(slice)
      // A sessions-only visits read cannot replace histories unless this caller recovered them.
      if (existing && (recovery || !existing.delta)
        && !(slice === 'visits' && existing.delta && !historiesRecovered)) {
        if (slice === 'buildings' || slice === 'visits') reusedTerritoryRead = true
        return existing.promise.then((bytes) => {
          if (slice === 'buildings') historiesRecovered = existing.historiesRecovered === true
          return bytes
        })
      }
      const canRecoverBuildings = slice === 'buildings' && recovery
        && (!demandBuildings || (buildingDemandRank[buildingModeRef.current] >= buildingDemandRank.zone && acquiredBuildingMode.current === buildingModeRef.current))
        && import.meta.env.VITE_TERRITORY_REALTIME_ENABLED === 'true'
        && territoryCheckpoint.baseline && syncBuildingsRef.current
      if (canRecoverBuildings) reusedTerritoryRead = true
      const entry: { promise: Promise<number>; delta: boolean; historiesRecovered?: boolean } = {
        promise: Promise.resolve(0),
        delta: Boolean(canRecoverBuildings || (recovery && slice === 'cardBoundaries') || (slice === 'visits' && historiesRecovered)),
      }
      const promise = canRecoverBuildings
        ? recoverTerritoryBuildings(territoryCheckpoint, buildingsRef.current.map((b) => b.id), syncBuildingsRef.current!)
          .then((bytes) => {
            entry.historiesRecovered = true
            historiesRecovered = true
            return bytes
          })
          .catch(() => {
            console.warn('[territory recovery] delta unavailable; loading full buildings')
            return fetchSlice(slice)
          })
        : fetchSlice(slice, Boolean(recovery), Boolean(recovery && historiesRecovered))
      entry.promise = promise
      recoveryReads.set(slice, entry)
      const clear = () => { if (recoveryReads.get(slice)?.promise === promise) recoveryReads.delete(slice) }
      void promise.then(clear, clear)
      return promise
    }
    const work = async () => {
      const start = performance.now()
      let totalBytes = 0
      // Capture BEFORE the reads, not after: changes during the snapshot must be recovered.
      const baseline = import.meta.env.VITE_TERRITORY_REALTIME_ENABLED === 'true'
        && (!demandBuildings || buildingDemandRank[buildingModeRef.current] >= buildingDemandRank.zone)
        && slices.includes('buildings') && slices.includes('visits')
        ? await fetchTerritoryClock().catch(() => {
          // Optional realtime metadata must never block the ordinary data load.
          console.warn('[territory realtime] clock unavailable; keeping previous watermark')
          return null
        }) : null

      // buildings와 cards가 둘 다 요청되면 buildings 먼저 fetch (의존성)
      if (options?.triggeredBy === 'navigation:building-demand' && slices.includes('buildings') && slices.includes('cards')) {
        const buildingsRead = read('buildings')
        const cardsRead = fetchSlice('cards', false, false, options?.strictGroups, buildingsRead)
        const remaining = buildingsRead.then(() => readSnapshotParts(slices.filter(s => s !== 'buildings' && s !== 'cards').map(read)))
          .then(bytes => bytes.reduce((a, b) => a + b, 0))
        const bytesArr = await readSnapshotParts([buildingsRead, cardsRead, remaining])
        totalBytes = bytesArr.reduce((a, b) => a + b, 0)
      } else if (slices.includes('buildings') && (slices.includes('cards') || slices.includes('visits'))) {
        const buildingsBytes = await read('buildings')
        totalBytes += buildingsBytes
        const remaining = slices.filter((s) => s !== 'buildings')
        const bytesArr = await readSnapshotParts(remaining.map(read))
        totalBytes += bytesArr.reduce((a, b) => a + b, 0)
      } else {
        const bytesArr = await readSnapshotParts(slices.map(read))
        totalBytes = bytesArr.reduce((a, b) => a + b, 0)
      }

      if (baseline && !reusedTerritoryRead && (!territoryCheckpoint.baseline || baseline > territoryCheckpoint.baseline)) {
        territoryCheckpoint.baseline = baseline
        territoryCheckpoint.cards.clear()
        territoryCheckpoint.applied.clear()
      }
      if (demandBuildings && slices.includes('buildings')) {
        acquiredBuildingMode.current = buildingSnapshotMode.current
        setLoadedBuildingMode(buildingSnapshotMode.current)
        setBuildingReadError(false)
      }
      const duration = Math.round(performance.now() - start)
      trackFetch({
        triggeredBy: options?.triggeredBy ?? 'fetchSlices',
        slices,
        approxBytes: totalBytes,
        durationMs: duration,
        timestamp: Date.now(),
      })
      // 에러 클리어는 fetchAll에서만 (부분 fetch는 다른 slice의 실패 상태를 가리지 않음)
    }
    const promise = work()
    if (slices.includes('buildings') && slices.includes('visits')) {
      territoryCheckpoint.snapshot = promise
      const clear = () => { if (territoryCheckpoint.snapshot === promise) territoryCheckpoint.snapshot = null }
      void promise.then(clear, clear)
    }
    return track(promise)
  }, [fetchSlice, territoryCheckpoint, recoveryReads, recipientReader, scopedHistories, clearCalendarWindows, historyRecovery, historyCoverage, demandBuildings, calendarScopeFeature, sharedReadOwner, recipientBuildingDemand, recipientMapVerifyReuse, recipientUser, deferBusinessRefresh, settingsDemand])

  // Business routes retain the complete snapshot; personal settings need configuration only.
  const fetchAll = useCallback(async (recovery = false) => {
    const settingsRead = settingsOnlyRef.current
    const entryRead = settingsRead ? null : entryPlanRef.current
    const entryOwner = entryReadOwnerRef.current
    if (settingsRead && (recovery || loadedOnceRef.current)) deferBusinessRefresh()
    const initialMap = loadedOnceRef.current ? undefined : personalMapEntryRef.current
    const generation = sharedReadOwner.generation
    const isCurrent = () => ((!sharedReadFreshness && !entryDemand) || (sharedReadOwner.active && generation === sharedReadOwner.generation))
      && (!entryRead || entryOwner === entryReadOwnerRef.current)
    if (!isCurrent()) throw new SupersededReadError('Initial read disposed')
    const fetchSession = recipientSnapshotSession.current
    // 자동 종료 함수 호출 (5분 디바운스, 백그라운드 fire-and-forget)
    if (!settingsRead && entryRead !== 'calendar' && Date.now() - lastAutoCloseAtRef.current > 5 * 60 * 1000) {
      lastAutoCloseAtRef.current = Date.now()
      void supabase.rpc('auto_close_stale_sessions').then((res) => {
        if (res.error && !res.error.message?.includes('Could not find the function')) {
          console.warn('[auto_close_stale_sessions] failed:', res.error)
        }
      })
    }
    // Clear previous failure before reading, never erase a failure reported by a slice.
    setError(null)
    try {
      const deadline = Date.now() + 45_000
      let retry = false
      while (true) {
        if (!isCurrent()) throw new SupersededReadError('Initial read disposed')
        try {
          const revision = deferredBusinessRevision.current
          const slices: Slice[] = settingsRead ? ['system'] : entryRead === 'calendar'
            ? ['calendar', 'specialPeriods', 'system'] : entryRead === 'service'
              ? ['calendar', 'cards', 'resources', 'serviceSessions', 'returnVisits', 'system'] : ALL_SLICES
          await withLoadDeadline(fetchSlices(slices, {
            triggeredBy: retry ? 'initial:calendar-scope-retry' : recovery ? 'foreground' : 'fetchAll',
            ...(entryRead ? { entryPlan: entryRead } : {}),
          }), Math.max(1, deadline - Date.now()), recovery ? 'foreground' : 'initial-load')
          if (!isCurrent()) throw new SupersededReadError('Initial read disposed')
          if (!settingsRead && settingsDemand) {
            if (revision !== deferredBusinessRevision.current && !settingsOnlyRef.current) {
              if (Date.now() >= deadline) throw new SupersededReadError('Settings changes still pending')
              retry = true
              continue
            }
            if (revision === deferredBusinessRevision.current) {
              businessReadRequiredRef.current = false
              setBusinessReadRequired(false)
            }
          }
          break
        } catch (failure) {
          // Several route changes may supersede initial reads. Finish a complete
          // replacement within one shared deadline, without swallowing real errors.
          if (!isCurrent() || (!calendarScopeFeature && !sharedReadFreshness)
            || (loadedOnceRef.current && !businessReadRequiredRef.current)
            || !(failure instanceof SupersededReadError) || Date.now() >= deadline) throw failure
          retry = true
        }
      }
      if (settingsRead) return
      if (entryRead) {
        if (entryRead === entryPlanRef.current) setEntrySnapshot(entryRead)
        return
      }
      loadedOnceRef.current = true
      if (recipientReader && fetchSession === recipientSnapshotSession.current) {
        if (initialMap) setInitialPersonalMapEntry(initialMap)
        if (!recipientBuildingDemand || recipientBuildingScopeRef.current !== 'none') setRecipientTerritoryLoaded(true)
        if (routeStartupReady) setBuildingReadError(false)
      }
    } catch (error) {
      if (!isCurrent()) throw error
      if (entryRead && entryRead !== entryPlanRef.current) throw error
      // A cold settings read can finish after the next route's newer startup.
      if (settingsRead && settingsDemand && (error instanceof SupersededReadError || !settingsOnlyRef.current)) throw error
      // Only a complete existing snapshot makes cancellation safe to leave on screen.
      if (error instanceof SupersededReadError && loadedOnceRef.current && !businessReadRequiredRef.current) throw error
      console.error('[fetchAll] failed:', error)
      const message = msg('자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.')
      // A background refresh failure must not unmount an editor with unsaved work.
      if (entryRead || (entrySnapshotRef.current !== null && !loadedOnceRef.current)) {
        setError(message)
        if (entrySnapshotRef.current) showToast(message, 'error')
      }
      else if (settingsDemand && businessReadRequiredRef.current && !settingsRead) setError(message)
      else if (loadedOnceRef.current) showToast(message, 'error')
      else if (routeStartupReady && recipientReader && sharedReadOwner.active
        && recipientBaseOwner.current === sharedReadOwner && fetchSession === recipientSnapshotSession.current) {
        // Base screens remain usable; only territory consumers own this retry.
        setBuildingReadError(true)
      }
      else setError(message)
      throw error
    } finally {
      if (isCurrent()) setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchSlices, settingsDemand, deferBusinessRefresh, entryDemand])

  useEffect(() => {
    if (!enabled) {
      if (historyRecovery) historyCoverage.invalidate()
      if (queuedVisitRefresh) {
        visitRefreshQueue.current?.reset()
        ++buildingFullReadVersion.current
      }
      // 로그인 전에는 받지 않는다. 다만 loading 을 반드시 내려야 한다 —
      // 안 그러면 로그인 화면이 '데이터 불러오는 중' 에서 멈춘다 (App.tsx)
      fetchStartedRef.current = false
      loadedOnceRef.current = false
      setEntrySnapshot(null)
      setCompleteEntryRequested(false)
      businessReadRequiredRef.current = settingsOnly
      setBusinessReadRequired(settingsOnly)
      ++deferredBusinessRevision.current
      recipientSnapshotSession.current += 1
      recipientBaseOwner.current = null
      setRecipientBaseReady(false)
      setRecipientTerritoryLoaded(false)
      setRecipientNavigationPending(0)
      territoryCheckpoint.baseline = null
      territoryCheckpoint.buildingsThrough = null
      territoryCheckpoint.cards.clear()
      territoryCheckpoint.applied.clear()
      setLoading(false)
      return
    }
    if (settingsDemand && fetchStartedRef.current
      && (settingsOnly || (!businessReadRequiredRef.current && loadedOnceRef.current))) return
    fetchStartedRef.current = true
    setLoading(true)
    const generation = sharedReadOwner.generation
    const isCurrent = () => !sharedReadFreshness || (sharedReadOwner.active && generation === sharedReadOwner.generation)
    fetchAll().then(async () => {
      if (!isCurrent()) return
      if (!loadedOnceRef.current || (settingsDemand && (settingsOnlyRef.current || businessReadRequiredRef.current))) return
      // "미배정 건물" 카드가 없으면 자동 생성
      const { data: existing } = await supabase
        .from('cards')
        .select('id')
        .eq('name', '미배정 건물')
        .limit(1)
      if (!isCurrent()) return
      const firstRegion = getRegionNames()[0]
      if (existing?.length === 0 && firstRegion) {
        await supabase.from('cards').insert({
          name: '미배정 건물',
          area: '미배정',
          region: firstRegion,
          type: '전체',
          status: '미배정',
        })
        if (isCurrent()) await fetchAll()
      }
    }).catch((error: unknown) => {
      if (isCurrent()) console.error('[initial load] failed:', error)
    })
  }, [fetchAll, enabled, territoryCheckpoint, historyRecovery, historyCoverage, queuedVisitRefresh, sharedReadFreshness, sharedReadOwner, settingsOnly, settingsDemand, entryPlan])

  // PWA 백그라운드 → 포어그라운드 복귀 시 자동 갱신
  // (브라우저 새로고침이 없는 PWA에서 최신 데이터 확보)
  //
  // Two-minute foreground cooldown. Buildings use delta recovery when a server
  // baseline exists; other domains and explicit manual refresh remain unchanged.
  useEffect(() => {
    if (!enabled) return   // 로그인 전에는 창을 다시 켜도 받지 않는다
    let lastFetchAt = Date.now()
    const VISIBILITY_DEBOUNCE_MS = 2 * 60 * 1000  // 2분
    const onVisible = () => {
      if (document.hidden) return
      if (Date.now() - lastFetchAt < VISIBILITY_DEBOUNCE_MS) return
      lastFetchAt = Date.now()
      void fetchAll(true).catch(() => { /* fetchAll exposes the failure on screen */ })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [fetchAll, enabled])

  // ── Phase 3: Mutation별 slice-scoped refetcher ─────────────
  // mutation 파일은 fetchAll: () => Promise<void> 를 기대하므로,
  // 도메인별로 적절한 slice만 refetch하는 함수를 만들어서 주입.
  // 결과: mutation 파일 손대지 않고 부분 refetch 적용.
  // Phase 5 hotfix: territory 분할에 따라 mutation별로 정밀 매핑
  const refreshSharedMutation = useCallback((slice: 'cards' | 'resources' | 'serviceSessions') => {
    const read = () => fetchSlices([slice], { triggeredBy: `mutation:${slice}` })
    if (!sharedReadFreshness) return read()
    const key = slice === 'serviceSessions' ? 'sessions' : slice
    const generation = sharedReadOwner.generation
    return sharedReadOwner.refresh(key, read,
      () => sharedReadOwner.active && generation === sharedReadOwner.generation,
      () => { ++sharedReadVersions[key] })
  }, [fetchSlices, sharedReadFreshness, sharedReadOwner, sharedReadVersions])
  const refetchServiceSessions = useCallback(
    () => refreshSharedMutation('serviceSessions'),
    [refreshSharedMutation],
  )

  // ── 건물 데이터를 서버 재조회 없이 화면에 반영 ────────────────
  // 건물 전체(약 440KB)를 다시 받는 대신 바뀐 부분만 갈아끼운다.
  // ⚠ 카드의 진행률·세대 수는 건물에서 계산되므로 함께 다시 계산해야 한다.
  //   (buildingsRef 는 다음 cards 조회가 쓰는 값이라 같이 갱신)
  const applyBuildingsChange = useCallback((update: (prev: Building[]) => Building[]) => {
    // React may defer the state updater; card totals must use this same snapshot.
    const next = update(buildingsRef.current)
    buildingsRef.current = next
    setBuildings(next)
    if (demandBuildings && buildingDemandRank[buildingModeRef.current] < buildingDemandRank.zone) return
    setCards(prevCards => prevCards.map(card => recipientReader && !recipientReader.allowsCard(card.id)
      ? card : recomputeCardStats(card, next)))
  }, [recipientReader, demandBuildings])

  // Realtime updates only the affected buildings and their visit histories.
  const readChangedBuildings = useCallback(async (buildingIds: number[], requireFresh = false, canApply: () => boolean = () => true) => {
    if (demandBuildings && buildingModeRef.current === 'landing') return true
    if (demandBuildings && buildingModeRef.current === 'home') {
      await fetchSlice('cards')
      return true
    }
    if (historyRecovery) ++historySyncsPending.current
    if (demandBuildings) ++buildingFullReadVersion.current
    const fullVersion = buildingFullReadVersion.current
    try {
      const versions = new Map(buildingIds.map((id) => {
        const version = (realtimeVersionsRef.current.get(id) ?? 0) + 1
        realtimeVersionsRef.current.set(id, version)
        return [id, version]
      }))
      const data = await fetchChangedBuildings(buildingIds)
      if (demandBuildings && !historyStoreActive.current) throw new SupersededReadError('Building detail disposed')
      // A previous map's in-flight read must not overwrite a newer map's response.
      const ids = new Set(buildingIds.filter((id) => versions.get(id) === realtimeVersionsRef.current.get(id)))
      if ((requireFresh || historyRecovery || demandBuildings) && ids.size !== new Set(buildingIds).size) throw new SupersededReadError('Building refresh superseded')
      if (historyRecovery && (fullVersion !== buildingFullReadVersion.current || buildingFullReadsPending.current)) {
        throw new SupersededReadError('Building scope changed during recovery')
      }
      // A queued post-write read will replace this whole batch before any caller
      // resolves. Do not briefly resurrect a cancelled record from this response.
      if (!canApply()) return false
      const previousScope = historyRecovery ? historyScope(buildingsRef.current) : ''
      const updated = data.buildings.filter((b) => ids.has(b.id))
      const unitIds = new Set([
        ...buildingsRef.current.filter((b) => ids.has(b.id)).flatMap((b) => b.units.map((u) => u.id)),
        ...updated.flatMap((b) => b.units.map((u) => u.id)),
      ])
      const visible = updated.filter((b) => !recipientReader || recipientReader.allowsCard(b.cardId))
      const updatedById = new Map(visible.map((b) => [b.id, b]))
      // A destination can arrive before the old building's removal snapshot.
      const incomingUnitIds = new Set(updated.flatMap((b) => b.units.map((u) => u.id)))
      const unaffectedUnitIds = new Set(buildingsRef.current.filter((b) => !ids.has(b.id))
        .flatMap((b) => b.units.map((u) => u.id)))
      applyBuildingsChange((current) => {
        const existing = new Set(current.map((b) => b.id))
        return [
          ...current.flatMap((b) => ids.has(b.id) ? (updatedById.has(b.id) ? [updatedById.get(b.id)!] : []) : [b]),
          ...visible.filter((b) => !existing.has(b.id)),
        ]
      })
      if (demandBuildings) {
        const complete = new Set(completeBuildingIdsRef.current)
        ids.forEach(id => { if (updatedById.has(id)) complete.add(id); else complete.delete(id) })
        completeBuildingIdsRef.current = complete
        setCompleteBuildingIds(complete)
      }
      // A delayed pre-save scoped read must not overwrite this authoritative update.
      if (scopedHistories || demandBuildings) ++historyReadVersion.current
      const visibleUnits = new Set(buildingsRef.current.flatMap(building => building.units.map(unit => unit.id)))
      setVisitHistories((current) => [...current.filter((h) => !unitIds.has(h.unitId)
        || (!incomingUnitIds.has(h.unitId) && unaffectedUnitIds.has(h.unitId))),
      ...data.histories.filter((h) => incomingUnitIds.has(h.unitId))]
        .filter(h => !scopedHistories || visibleUnits.has(h.unitId))
        .sort((a, b) => (b.createdAt ?? b.visitedAt).localeCompare(a.createdAt ?? a.visitedAt)))
      if (historyRecovery) historyCoverage.applyDelta(previousScope, historyScope(buildingsRef.current))
      if (demandBuildings && needsBuildingSummaries(buildingModeRef.current)) await fetchSlice('cards')
      return true
    } catch (error) {
      if (historyRecovery) historyCoverage.invalidate()
      throw error
    } finally {
      if (historyRecovery) --historySyncsPending.current
    }
  }, [applyBuildingsChange, recipientReader, scopedHistories, historyRecovery, historyCoverage, demandBuildings, fetchSlice])

  const syncChangedBuildings = useCallback(async (ids: number[], requireFresh = false) => {
    await readChangedBuildings(ids, requireFresh)
  }, [readChangedBuildings])
  const ensureBuildingDetail = useCallback(async (id: number) => {
    if (!demandBuildings) return
    if (!buildingsRef.current.some(building => building.id === id)) throw new Error('Building unavailable')
    if (completeBuildingIdsRef.current.has(id)) return
    const pending = buildingDetailReads.current.get(id)
    if (pending) return pending
    const work = withLoadDeadline(syncChangedBuildings([id], true), 45_000, 'building-detail').then(() => {
      if (!completeBuildingIdsRef.current.has(id)) throw new Error('Building no longer available')
    })
    buildingDetailReads.current.set(id, work)
    try { await work } finally { if (buildingDetailReads.current.get(id) === work) buildingDetailReads.current.delete(id) }
  }, [demandBuildings, syncChangedBuildings])
  const buildingDetailReader = useMemo(() => demandBuildings ? {
    ready: (id: number) => completeBuildingIds.has(id), ensure: ensureBuildingDetail,
  } : null, [demandBuildings, completeBuildingIds, ensureBuildingDetail])
  const latestBuildingRead = useRef(readChangedBuildings)
  useEffect(() => { latestBuildingRead.current = readChangedBuildings }, [readChangedBuildings])

  useEffect(() => { syncBuildingsRef.current = syncChangedBuildings }, [syncChangedBuildings])

  const syncVisitOrRealtime = useCallback(async (ids: number[]) => {
    if (!queuedVisitRefresh) return syncChangedBuildings(ids)
    if (!historyStoreActive.current) throw new SupersededReadError('Building store disposed')
    // Count queued callers too: foreground must not reuse histories while a
    // required post-write read is still waiting behind an older realtime read.
    ++historySyncsPending.current
    try {
      visitRefreshQueue.current ??= createVisitSignalQueue((batch, canApply) => latestBuildingRead.current(batch, false, canApply),
        dedupVisitSignals ? fetchBuildingSignalProof : undefined)
      await visitRefreshQueue.current.read(ids)
    } catch (error) {
      historyCoverage.invalidate()
      throw error
    } finally {
      --historySyncsPending.current
    }
  }, [queuedVisitRefresh, syncChangedBuildings, historyCoverage, dedupVisitSignals])

  const syncTerritorySignals = useCallback(async (rows: TerritorySignal[]) => {
    if (!historyStoreActive.current) throw new SupersededReadError('Building store disposed')
    ++historySyncsPending.current
    try {
      visitRefreshQueue.current ??= createVisitSignalQueue((batch, canApply) => latestBuildingRead.current(batch, false, canApply), fetchBuildingSignalProof)
      await visitRefreshQueue.current.signals(rows)
    } catch (error) {
      historyCoverage.invalidate()
      throw error
    } finally { --historySyncsPending.current }
  }, [historyCoverage])

  const refreshVisitUnit = useCallback(async (unitId: number) => {
    const session = recipientSnapshotSession.current
    const building = buildingsRef.current.find((b) => b.units.some((u) => u.id === unitId))
    try {
      if (!building) throw new Error('Unit is no longer in the local building snapshot')
      // Use the same version guard as realtime; do not join a pre-save read.
      await syncVisitOrRealtime([building.id])
    } catch {
      if (queuedVisitRefresh && !historyStoreActive.current) throw new SupersededReadError('Building store disposed')
      // The write already succeeded. Recover authoritative status/history, not
      // just the optimistic patch, if the targeted read is unavailable.
      try {
        await retryVisitRecovery(
          () => fetchSlices(['buildings', 'cards', 'visits'], { triggeredBy: 'mutation:visit-recovery' }),
          () => historyStoreActive.current && session === recipientSnapshotSession.current,
        )
      } catch (error) {
        if (historyStoreActive.current && session === recipientSnapshotSession.current) {
          showToast(msg('자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.'), 'error')
        }
        throw error
      }
    }
  }, [fetchSlices, syncVisitOrRealtime, queuedVisitRefresh])

  const territoryRealtime = useMemo(() => ({ sync: syncVisitOrRealtime, checkpoint: territoryCheckpoint,
    syncSignals: dedupVisitSignals ? syncTerritorySignals : undefined }),
  [syncVisitOrRealtime, territoryCheckpoint, dedupVisitSignals, syncTerritorySignals])

  // 세대 추가/삭제
  const appendUnits = useCallback((buildingId: number, units: Unit[]) => {
    if (units.length === 0) return
    applyBuildingsChange((prev) => prev.map((building) => (
      building.id === buildingId
        ? { ...building, units: [...building.units, ...units.filter((u) => !building.units.some((x) => x.id === u.id))] }
        : building
    )))
  }, [applyBuildingsChange])

  // 다른 기기에서 새로 만든 세대만 가져온다. 전체 buildings slice는 400KB가 넘어
  // 일괄 추가 때마다 다시 받지 않는다. 신호보다 건물이 늦게 보인 경우에만 전체 복구한다.
  const syncCreatedUnits = useCallback(async (unitIds: number[]): Promise<void> => {
    if (demandBuildings && buildingModeRef.current === 'landing') return
    if (demandBuildings && buildingModeRef.current === 'home') {
      await fetchSlice('cards')
      return
    }
    const ids = Array.from(new Set(unitIds.filter(Number.isFinite)))
    if (ids.length === 0) return
    const result = await supabase.from('units')
      .select('id, building_id, number, status, is_chinese, is_restaurant, usage_type, memo, regular_visits(visitor_name, registered_at)')
      .in('id', ids)
    if (result.error) throw new Error('Created unit sync failed', { cause: result.error })

    const rows = (result.data ?? []) as RawUnit[]
    const knownBuildingIds = new Set(buildingsRef.current.map((building) => building.id))
    if (rows.some((row) => !knownBuildingIds.has(row.building_id))) {
      await fetchSlices(['buildings', 'cards'], { triggeredBy: 'realtime:unit-created-recovery' })
      return
    }

    const rowsByBuilding = new Map<number, RawUnit[]>()
    rows.forEach((row) => rowsByBuilding.set(row.building_id, [...(rowsByBuilding.get(row.building_id) ?? []), row]))
    applyBuildingsChange((current) => current.map((building) => {
      const created = rowsByBuilding.get(building.id)
      if (!created?.length) return building
      const existingIds = new Set(building.units.map((unit) => unit.id))
      return {
        ...building,
        units: [...building.units, ...created.filter((row) => !existingIds.has(row.id)).map(toUnit)]
          .sort((a, b) => compareUnitNumbers(a.number, b.number)),
      }
    }))
    if (demandBuildings && needsBuildingSummaries(buildingModeRef.current)) await fetchSlice('cards')
  }, [applyBuildingsChange, fetchSlices, demandBuildings, fetchSlice])

  const removeUnit = useCallback((unitId: number) => {
    applyBuildingsChange((prev) => prev.map((building) => (
      building.units.some((u) => u.id === unitId)
        ? { ...building, units: building.units.filter((u) => u.id !== unitId) }
        : building
    )))
  }, [applyBuildingsChange])

  // Realtime 삭제 신호는 전체 목록을 다시 받지 않고 관련 메모리만 걷어낸다.
  // building 신호의 unitIds는 서버가 삭제 직전에 수집하므로 cascade 뒤에도 정확하다.
  const applyPlaceDeletionSignal = useCallback((signal: PlaceDeletionSignal) => {
    // This local patch is authoritative even without a replacement resources read.
    if (sharedReadFreshness) ++sharedReadVersions.resources
    if (demandBuildings) {
      ++buildingFullReadVersion.current
      ++historyReadVersion.current
      if (signal.buildingId != null) realtimeVersionsRef.current.set(signal.buildingId, (realtimeVersionsRef.current.get(signal.buildingId) ?? 0) + 1)
      if (signal.targetType === 'building' && signal.buildingId != null) {
        const complete = new Set(completeBuildingIdsRef.current)
        complete.delete(signal.buildingId)
        completeBuildingIdsRef.current = complete
        setCompleteBuildingIds(complete)
      }
      if (needsBuildingSummaries(buildingModeRef.current)) void fetchSlice('cards').catch(error => {
        console.error('[home card summary] deletion refresh failed', error)
        showToast(msg('자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.'), 'error')
      })
    }
    const { unitIds, returnVisitIds } = resolvePlaceDeletionScope(
      buildingsRef.current,
      returnVisits,
      signal,
    )

    applyBuildingsChange((current) => signal.targetType === 'building'
      ? current.filter((building) => building.id !== signal.buildingId)
      : current.map((building) => building.units.some((unit) => unitIds.has(unit.id))
          ? { ...building, units: building.units.filter((unit) => !unitIds.has(unit.id)) }
          : building))
    setVisitHistories((current) => current.filter((visit) => !unitIds.has(visit.unitId)))
    setReturnVisits((current) => current.filter((visit) => !returnVisitIds.has(visit.id)))
    setReturnVisitLogs((current) => current.filter((log) => !returnVisitIds.has(log.returnVisitId)))
    setEventRestaurantAssignments((current) => current.filter(
      (assignment) => !isRestaurantAssignmentDeleted(assignment, signal, unitIds),
    ))
  }, [applyBuildingsChange, returnVisits, demandBuildings, fetchSlice, sharedReadFreshness, sharedReadVersions])

  // 방문 기록 등으로 세대 하나가 바뀐 경우
  const patchUnit = useCallback((unitId: number, patch: Partial<Unit>) => {
    applyBuildingsChange((prev) => prev.map((building) => (
      building.units.some((u) => u.id === unitId)
        ? { ...building, units: building.units.map((u) => (u.id === unitId ? { ...u, ...patch } : u)) }
        : building
    )))
  }, [applyBuildingsChange])
  const refetchCards = useCallback(
    // 카드 추가·수정·인도자 배정 — buildings 안 건드림 (가벼움)
    () => refreshSharedMutation('cards'),
    [refreshSharedMutation],
  )
  const refetchBuildings = useCallback(
    // 건물 추가·수정·삭제, 호수 추가·삭제 — units 변동 가능
    () => fetchSlices(['buildings', 'cards'], { triggeredBy: 'mutation:buildings' }),
    [fetchSlices],
  )
  const refetchCardBoundaries = useCallback(
    // Post-write reads must be fresh, but unchanged boundary coordinates stay cached.
    () => fetchSlices(['cardBoundaries'], { triggeredBy: 'mutation:cardBoundaries' }),
    [fetchSlices],
  )
  const refetchCalendar = useCallback(
    () => fetchSlices(['calendar'], { triggeredBy: 'mutation:calendar' }),
    [fetchSlices],
  )
  const refetchCalendarAndVisits = useCallback(
    () => fetchSlices(['calendar', 'visits'], { triggeredBy: 'mutation:calendar:participant-removal' }),
    [fetchSlices],
  )
  const retryBuildingRead = useCallback(async () => {
    if (routeStartupReady && recipientReader && !sharedReadOwner.active) throw new SupersededReadError('Territory retry disposed')
    if (buildingDemandRead.current) return buildingDemandRead.current
    const trackRecipientRetry = recipientNavigationReady && Boolean(recipientReader)
    if (trackRecipientRetry) setRecipientNavigationPending(count => count + 1)
    setBuildingReadError(false)
    const work = (async () => {
      try {
        if (routeStartupReady && recipientReader) {
          await fetchAll()
          return
        }
        for (let attempt = 0; ; attempt++) {
          try {
            // A summary-ready home only needs names. A deferred home must also read
            // cards/history, but its already-loaded sessions need no duplicate read.
            const slices: Slice[] = acquiredBuildingMode.current === 'home' && buildingModeRef.current === 'calendar'
              ? ['buildings'] : acquiredBuildingMode.current === 'landing' && needsBuildingSummaries(buildingModeRef.current)
                ? ['buildings', 'cards', 'visitHistories'] : ['buildings', 'cards', 'visits']
            await withLoadDeadline(fetchSlices(slices, { triggeredBy: 'navigation:building-demand' }), 45_000, 'building-navigation')
            return
          } catch (failure) {
            if (!historyStoreActive.current) return
            if (!(failure instanceof SupersededReadError) || attempt >= 2) throw failure
          }
        }
      } catch (failure) {
        if (historyStoreActive.current) setBuildingReadError(true)
        throw failure
      }
    })()
    buildingDemandRead.current = work
    try { await work } finally {
      if (buildingDemandRead.current === work) buildingDemandRead.current = null
      if (trackRecipientRetry && sharedReadOwner.active) setRecipientNavigationPending(count => count - 1)
    }
  }, [fetchSlices, fetchAll, routeStartupReady, recipientReader, sharedReadOwner, recipientNavigationReady])
  useEffect(() => {
    if (!enabled || settingsOnly || businessReadRequired || !demandBuildings || loading || !loadedOnceRef.current || buildingReadError) return
    if (loadedBuildingMode != null && buildingDemandRank[loadedBuildingMode] >= buildingDemandRank[buildingMode]) return
    void retryBuildingRead().catch(() => { /* demand gate owns retry */ })
  }, [enabled, settingsOnly, businessReadRequired, demandBuildings, loading, loadedBuildingMode, buildingMode, buildingReadError, retryBuildingRead])
  const previousCalendarScope = useRef(calendarScope)
  const readPersonalMap = useCallback(() => withLoadDeadline(fetchSlices(
    // Even card maps consume restaurant assignments and informal search results.
    recipientBuildingDemand ? ['calendar', 'buildings', 'cards', 'visits', 'cardBoundaries', 'resources'] : ['calendar', 'serviceSessions', 'resources'],
    { triggeredBy: 'navigation:personal-map' },
  )), [fetchSlices, recipientBuildingDemand])
  const personalMapRead = usePersonalMapRead(personalMapKey, enabled && !settingsOnly && !businessReadRequired,
    !loading && loadedOnceRef.current, readPersonalMap,
    personalMapEntry !== undefined && personalMapEntry === initialPersonalMapEntry)
  const retryPersonalMap = personalMapRead.retry
  const retryRecipientDetails = useCallback(async () => { retryPersonalMap() }, [retryPersonalMap])
  const calendarCacheIdentity = useRef({ role, recipientUser })
  // Read-only display selection: avoid unmounting the entire app for one render
  // before the navigation effect publishes an already-complete cached snapshot.
  const navigationEvents = calendarCachedScreenEnabled() && enabled && !businessReadRequired && loadedCalendarScope !== calendarScope
    && calendarCacheIdentity.current.role === role && calendarCacheIdentity.current.recipientUser === recipientUser
    && calendarRefreshesPending.current === 0
    ? readCalendarNavigationCache(calendarWindows.current, calendarScope) : undefined
  useEffect(() => {
    const previous = calendarCacheIdentity.current
    if (previous.role !== role || previous.recipientUser !== recipientUser) clearCalendarWindows()
    calendarCacheIdentity.current = { role, recipientUser }
  }, [role, recipientUser, clearCalendarWindows])
  useEffect(() => {
    const changed = previousCalendarScope.current !== calendarScope
    previousCalendarScope.current = calendarScope
    if (changed) ++calendarNavigationRequest.current
    if (!enabled) { clearCalendarWindows(); return }
    if (settingsOnly || businessReadRequired) return
    // The map entry owns a fresh calendar + scope check, even on a cache hit.
    if (personalMap || (recipientBuildingDemand && recipientBuildingScope !== 'none')) return
    if (!changed) return
    const cached = calendarNavigationReuseEnabled() && calendarRefreshesPending.current > 0
      ? undefined : readCalendarNavigationCache(calendarWindows.current, calendarScope)
    if (cached) {
      ++calendarReadVersion.current
      publishCalendarEvents(cached)
      recipientCalendarRef.current = undefined
      calendarSnapshotComplete.current = false
      setLoadedCalendarScope(calendarScope)
      setCalendarReadError(false)
      return
    }
    const priority = recipientNavigationReady && role === 'user' && recipientReader && calendarScope !== 'full'
    const navigationRequest = calendarNavigationRequest.current
    const navigationRead = priority ? readNavigationCalendar(calendarScope, navigationRequest) : undefined
    void fetchSlices(['calendar'], { triggeredBy: 'navigation:calendar',
      ...(priority ? { navigationScope: calendarScope, navigationRequest, navigationRead } : {}),
    }).catch(() => { /* calendar gate exposes retry */ })
  }, [calendarScope, enabled, fetchSlices, clearCalendarWindows, publishCalendarEvents, personalMap, recipientNavigationReady, role, recipientReader, readNavigationCalendar, recipientBuildingDemand, recipientBuildingScope, settingsOnly, businessReadRequired])
  const refreshCalendarParticipants = useCallback((eventIds: number[] | null, background = false): Promise<void> => {
    if (background && deferBusinessRefresh()) return Promise.resolve()
    clearCalendarWindows()
    if (eventIds === null) dirtyParticipantIds.current = null
    else eventIds.forEach(id => dirtyParticipantIds.current?.add(id))
    const lifecycle = participantLifecycle.current
    ++calendarRefreshesPending.current
    const work = async () => {
      // Retry invalidated responses, not network failures. Each attempt uses the
      // current visible snapshot; never wait on our own recipient queue.
      while (lifecycle === participantLifecycle.current) {
        if (background && deferBusinessRefresh()) return
        // A membership signal can arrive during initial/full loading. Patch after
        // that read rather than superseding it or letting it overwrite the patch.
        while (calendarReadsPending.current) await calendarReadsIdle.current
        if (lifecycle !== participantLifecycle.current) return
        const epoch = calendarCacheEpoch.current
        const scope = calendarScopeRef.current
        const version = calendarReadVersion.current
        const dirty = dirtyParticipantIds.current
        const ids = calendarEventsRef.current.filter(event => dirty === null || dirty.has(event.id)).map(event => event.id)
        if (!ids.length) { dirtyParticipantIds.current = new Set(); return }
        const participants = await withLoadDeadline(readCalendarParticipants(ids), 45_000, 'calendar-participants')
        if (lifecycle !== participantLifecycle.current) return
        if (epoch !== calendarCacheEpoch.current || version !== calendarReadVersion.current || scope !== calendarScopeRef.current) continue
        const update = (events: CalendarEvent[]) => events.map(event => participants.has(event.id)
          ? { ...event, ...participants.get(event.id)! } : event)
        publishCalendarEvents(update(calendarEventsRef.current))
        if (recipientCalendarRef.current) recipientCalendarRef.current = update(recipientCalendarRef.current)
        dirtyParticipantIds.current = new Set()
        return
      }
    }
    const next = recipientQueue.current.catch(() => {}).then(work)
    recipientQueue.current = next
    // The caller reports background failures without marking visible data unreadable.
    return next.finally(() => { --calendarRefreshesPending.current })
  }, [clearCalendarWindows, publishCalendarEvents, deferBusinessRefresh])
  const refreshUpdatedEvent = useCallback(async (eventId: number) => {
    clearCalendarWindows()
    if (!calendarSnapshotComplete.current || calendarReadsPending.current || !recipientCalendarRef.current?.some(event => event.id === eventId)) {
      throw new Error('Complete calendar snapshot required')
    }
    const version = ++calendarReadVersion.current
    const event = await fetchUpdatedCalendarEvent(eventId)
    if (version !== calendarReadVersion.current) throw new SupersededReadError('Calendar refresh superseded')
    const next = recipientCalendarRef.current.map(current => current.id === eventId ? event : current)
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id - b.id)
    recipientCalendarRef.current = next
    publishCalendarEvents(next)
  }, [clearCalendarWindows, publishCalendarEvents])
  const refreshAssignmentEvent = useCallback(async (eventId: number) => {
    clearCalendarWindows()
    // A cached screen can safely replace one fully read event without claiming
    // that the rest of its calendar snapshot is complete.
    if (calendarReadsPending.current) return
    const version = ++calendarReadVersion.current
    const scope = calendarScopeRef.current
    const event = await fetchUpdatedCalendarEvent(eventId)
    if (version !== calendarReadVersion.current || scope !== calendarScopeRef.current) return
    const replace = (events: CalendarEvent[]) => events.map(current => current.id === eventId ? event : current)
    if (!calendarEventsRef.current.some(current => current.id === eventId)) return
    publishCalendarEvents(replace(calendarEventsRef.current))
    if (recipientCalendarRef.current) recipientCalendarRef.current = replace(recipientCalendarRef.current)
  }, [clearCalendarWindows, publishCalendarEvents])
  const refreshMovedBuilding = useCallback(async (buildingId: number) => {
    if (buildingFullReadsPending.current) throw new Error('Building snapshot refresh in progress')
    const version = buildingFullReadVersion.current
    await syncChangedBuildings([buildingId], true)
    // A full read that started during the targeted read must not silently win.
    if (version !== buildingFullReadVersion.current) throw new Error('Building snapshot changed during move')
  }, [syncChangedBuildings])
  const refetchCommunication = useCallback(
    () => fetchSlices(['communication'], { triggeredBy: 'mutation:communication' }),
    [fetchSlices],
  )
  const refetchReturnVisits = useCallback(
    // 정기방문은 regular_visits가 buildings.units에 nested → buildings도
    () => fetchSlices(['buildings', 'returnVisits'], { triggeredBy: 'mutation:returnVisits' }),
    [fetchSlices],
  )
  const refetchReturnVisitDetails = useCallback(
    // Logs and nicknames do not change recipient territory membership.
    () => fetchSlices(['returnVisitDetails'], { triggeredBy: 'mutation:returnVisitDetails' }),
    [fetchSlices],
  )
  const refetchSpecialPeriods = useCallback(
    () => fetchSlices(['specialPeriods'], { triggeredBy: 'mutation:specialPeriods' }),
    [fetchSlices],
  )
  const refetchResources = useCallback(
    () => refreshSharedMutation('resources'),
    [refreshSharedMutation],
  )
  const refreshRestaurantBuildings = useCallback(async (buildingIds: number[]) => {
    try {
      await syncChangedBuildings(buildingIds)
      await refetchResources()
    } catch {
      await fetchSlices(['buildings', 'cards', 'visits', 'resources'], { triggeredBy: 'mutation:restaurantBuildings' })
    }
  }, [syncChangedBuildings, refetchResources, fetchSlices])
  const refetchRestaurantRequests = useCallback(
    () => fetchSlices(['restaurantRequests', 'buildings', 'visits'], { triggeredBy: 'mutation:restaurantRequests' }),
    [fetchSlices],
  )

  const refetchRestaurantRequestDetails = useCallback(
    () => fetchSlices(['restaurantRequests'], { triggeredBy: 'mutation:restaurantRequestDetails' }),
    [fetchSlices],
  )

  const refreshRestaurantVisit = useCallback(async (unitId: number) => {
    try {
      // Catalog details are not in the recipient store. Resolve the current parent
      // on the server, also covering a unit moved since the sheet was opened.
      const { data, error } = await supabase.from('units')
        .select('id, building_id').eq('id', unitId).single()
      if (error) throw error
      if (data?.id !== unitId || !Number.isSafeInteger(data.building_id) || data.building_id <= 0) {
        throw new Error('Restaurant unit is unavailable')
      }
      await syncChangedBuildings([data.building_id])
    } catch {
      // The insert has committed; recover through the existing authoritative path.
      await refetchRestaurantRequests()
    }
  }, [refetchRestaurantRequests, syncChangedBuildings])

  // ── Mutations ─────────────────────────────────────────────
  const { getRecordServiceSession, startServiceSession, endServiceSession } =
    makeServiceSessionMutations({
      fetchAll: refetchServiceSessions,
      serviceSessions, buildings,
      narrowSessionRead: Boolean(recentSessionScope(role, sessionUserName)),
    })

  const { assignCardToEventParticipant, assignCardsToEventParticipantsBulk } =
    makeEventAssignmentMutations({ fetchAll: refetchCalendar, refreshEvent: refreshAssignmentEvent })

  const {
    assignLeaderToCard,
    setCardLeaders,
    setMultipleCardLeaders,
    toggleUserOnCard,
    createCard,
    deleteCards,
  } = makeCardMutations({ fetchAll: refetchCards, cards })

  // 특정 날짜에 활성화된 특별봉사 시즌 id 반환 (없으면 null)
  const getActiveSpecialPeriodIdForDate = (dateStr: string): number | null =>
    findActivePeriodId(specialPeriods, dateStr)

  const {
    updateUnitStatus,
    toggleInvitationLeft,
    quickLogVisit,
    updateUnitFlags,
    undoLatestVisit,
    updateVisitHistory,
    addVisitHistory,
    deleteVisitHistory,
  } = makeVisitMutations({ refreshUnit: refreshVisitUnit, visitHistories, buildings, cards, getRecordServiceSession, getActiveSpecialPeriodIdForDate, patchUnit })

  const {
    createBuilding,
    createBuildingForPlacement,
    importBuildings,
    addUnitToBuilding,
    setBuildingAccess,
    deleteUnitFromBuilding,
    deleteBuilding,
    deleteBuildings,
    mergeDuplicateBuildings,
    updateBuilding,
    setUnitsSurveyed,
    moveBuildingToCard,
    reassignBuildingsToCards,
  } = makeBuildingMutations({
    role, fetchAll: refetchBuildings, buildings, cards, appendUnits, removeUnit,
    refreshBuilding: (buildingId) => syncChangedBuildings([buildingId]),
    refreshMovedBuilding: (import.meta.env.VITE_BUILDING_MOVE_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && !recipientReader
      ? refreshMovedBuilding : undefined,
    // Scoped stores must re-evaluate card access after creation/address changes.
    refreshCreatedBuilding: (import.meta.env.VITE_BUILDING_CREATE_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && !recipientReader
      ? (buildingId) => syncChangedBuildings([buildingId]) : undefined,
  })

  const { saveCardBoundary, deleteCardBoundary, restoreCardBoundaries, mergeCardBoundaries, undoMergeCardBoundaries } = makeCardBoundaryMutations({ fetchAll: refetchCardBoundaries, cardBoundaries, buildings })

  const {
    createCalendarEvent,
    createRepeatCalendarEvents,
    updateCalendarEvent,
    updateCalendarEventSeries,
    deleteCalendarEvent,
    deleteCalendarEventSeries,
    linkEventsToSeries,
    applyToEvent,
    applyToCartEvent,
    manageCartApplication,
    setCartTeamLeader,
    removeParticipantFromEvent,
    addParticipantToEvent,
  } = makeCalendarMutations({
    fetchAll: refetchCalendar,
    refreshApplication: calendarApplicationRefreshEnabled() ? async (eventId, cancelled) => {
      if (!calendarEventsRef.current.some(event => event.id === eventId)) throw new Error('Calendar event not loaded')
      if (cancelled) await assertUnassignedCalendarEvent(eventId)
      await refreshCalendarParticipants([eventId])
    } : undefined,
    refreshUpdatedEvent: (import.meta.env.VITE_CALENDAR_EVENT_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && !recipientReader
      ? refreshUpdatedEvent : undefined,
    refetchAfterParticipantRemoval: refetchCalendarAndVisits,
    calendarEvents,
  })

  const {
    toggleRegularVisit,
    setRegularVisitor,
    toggleChinese,
    addReturnVisitLog,
    createManualReturnVisit,
    updateReturnVisitLog,
    deleteReturnVisitLog,
    deleteReturnVisit,
    updateReturnVisitNickname,
    updateReturnVisitAddress,
    reassignReturnVisit,
  } = makeRegularVisitMutations({
    fetchAll: refetchReturnVisits,
    refreshDetails: refetchReturnVisitDetails,
    refreshLogEdit: refetchReturnVisitDetails,
    refreshChinese: (import.meta.env.VITE_CHINESE_FLAG_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && !recipientReader
      ? (buildingId) => syncChangedBuildings([buildingId]) : undefined,
    refreshAddress: (import.meta.env.VITE_RETURN_VISIT_ADDRESS_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true' && !recipientReader
      ? refetchReturnVisitDetails : undefined,
    buildings, cards, returnVisits,
  })

  // ── 도메인별 mutation 분리 (storeMutations.ts) ──────────────
  const { createNotice, deleteNotice } = makeNoticeMutations({ fetchAll: refetchCommunication })
  const { createSpecialPeriod, updateSpecialPeriod, deleteSpecialPeriod } = makeSpecialPeriodMutations({ fetchAll: refetchSpecialPeriods })
  const {
    createTerritoryRegion, updateTerritoryRegion, moveTerritoryRegion, deleteTerritoryRegion,
  } = makeTerritoryRegionMutations({ fetchAll: refetchCards })

  const {
    createInformalPlace,
    updateInformalPlace,
    saveInformalShape,
    uploadInformalAsset,
    deleteInformalAsset,
    deleteInformalAssets,
    createInformalGroup,
    renameInformalGroup,
    deleteInformalGroup,
    moveAssetToGroup,
    moveAssetsToGroup,
    assignInformalToUser,
    removeInformalAssignment,
    assignRestaurantToUser,
    removeRestaurantAssignment,
    toggleBuildingRestaurant,
    removeRestaurantUnit,
    bulkSetRestaurantFlag,
  } = makeV2AssignmentMutations({
    fetchAll: refetchResources, refreshRestaurantBuildings,
    calendarEvents, eventInformalAssignments, eventRestaurantAssignments, refreshAssignmentEvent,
    refreshGroups: (import.meta.env.VITE_INFORMAL_GROUP_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
      ? () => fetchSlices(['informalGroups'], { triggeredBy: 'mutation:informalGroups' }) : undefined,
    // Only rename recovery requires groups; ordinary startup remains nonfatal.
    refreshGroupsFallback: () => fetchSlices(['resources'], { triggeredBy: 'mutation:informalGroups:recovery', strictGroups: true }),
  })

  const {
    addRestaurantVisit,
    registerRestaurant,
    submitRestaurantRequest,
    updateRestaurantRequestMemo,
    approveRestaurantRequest,
    rejectRestaurantRequest,
  } = makeRestaurantServiceMutations({
    fetchAll: refetchRestaurantRequests, buildings, cardBoundaries,
    refreshRequests: refetchRestaurantRequestDetails,
    refreshVisit: (import.meta.env.VITE_RESTAURANT_VISIT_REFRESH_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
      ? refreshRestaurantVisit : undefined,
  })

  // app_settings 키/값 서버 저장 (기기 간 공유). 캘린더 프리셋 등에 사용.
  const upsertGlobalSetting = async (key: string, value: string): Promise<boolean> => {
    const previousValue = globalSettingsRef.current[key]
    const optimisticSettings = { ...globalSettingsRef.current, [key]: value }
    applyCongregationSettings(optimisticSettings)
    globalSettingsRef.current = optimisticSettings
    setGlobalSettings(optimisticSettings)
    const { error } = await supabase.from('app_settings').upsert({ key, value }, { onConflict: 'key' })
    if (error) {
      console.warn('[app_settings] 저장 실패', error)
      // 같은 키에 더 최신 저장이 시작됐다면 이전 실패가 새 값을 되돌리지 않는다.
      if (globalSettingsRef.current[key] === value) {
        const next = { ...globalSettingsRef.current }
        if (previousValue === undefined) delete next[key]
        else next[key] = previousValue
        applyCongregationSettings(next)
        globalSettingsRef.current = next
        setGlobalSettings(next)
      }
      showToast(msg('설정을 저장하지 못했습니다.'), 'error')
      return false
    }
    return true
  }

  const recipientDetailsReady = (recipientBuildingDemand ? recipientBuildingScope !== 'none' && personalMapRead.ready : recipientTerritoryLoaded) && recipientNavigationPending === 0
    && !(recipientNavigationReady && buildingReadError)
  const recipientFullReader = useMemo(() => ({
    ready: recipientDetailsReady, mapReady: recipientDetailsReady, error: (routeStartupReady && buildingReadError) || (recipientBuildingDemand && personalMapRead.error),
    // The first snapshot is already loading every personal slice; there is nothing more to ask for.
    request: recipientBuildingDemand ? requestRecipientBuildings : () => {}, requestMap: recipientBuildingDemand ? requestRecipientBuildings : () => {},
    retry: recipientBuildingDemand ? retryRecipientDetails : routeStartupReady ? retryBuildingRead : () => fetchAll(),
  }), [recipientDetailsReady, fetchAll, routeStartupReady, buildingReadError, retryBuildingRead, recipientBuildingDemand, requestRecipientBuildings, personalMapRead.error, retryRecipientDetails])
  // Calendar/zone tiers carry placeholder coordinates; only map/full (or eager) buildings are real places.
  const storePlaces = recipientBuildingDemand ? recipientDetailsReady : !demandBuildings || (loadedBuildingMode != null && buildingDemandRank[loadedBuildingMode] >= buildingDemandRank.map)
  const serviceLabelSource = useMemo(() => ({ revision: labelRevision, storePlaces }), [labelRevision, storePlaces])
  const entryScreenReady = entryScreen !== null && entrySnapshot === entryScreen && !businessReadRequired
  const entryIncomplete = !loadedOnceRef.current && (entryScreen !== null || entrySnapshot !== null)

  return {
    entryRead: entryScreen === null ? null : {
      screenReady: entryScreenReady, detailsReady: loadedOnceRef.current,
      error: Boolean(error), request: requestEntryDetails, retry: fetchAll,
    },
    // Local editor promotion must not unmount its parent calendar and lose its open state.
    buildingScopeReady: recipientReader ? recipientBuildingDemand ? requestedRecipientBuildings.scope === 'none' || recipientDetailsReady : recipientTerritoryLoaded
      : !demandBuildings || (loadedBuildingMode != null && buildingDemandRank[loadedBuildingMode] >= buildingDemandRank[routeBuildingMode]),
    // Display calendars may finish first; detail/edit consumers still wait for
    // the complete recipient scope, including revocations and cancelled teams.
    territoryScopeReady: recipientReader ? recipientDetailsReady : undefined,
    requestTerritory: recipientBuildingDemand ? requestRecipientBuildings : undefined,
    recipientBaseReady: Boolean(recipientReader) && recipientBaseReady && !businessReadRequired
      && (!entryIncomplete || entryScreenReady),
    // 0173: a volunteer's 나의 봉사 can open before personal territory; its tools wait here.
    fullBuildingReader: recipientReader ? recipientFullReader : demandBuildings ? {
      ready: loadedBuildingMode === 'full', error: buildingReadError,
      request: requestFullBuildings, retry: retryBuildingRead,
      mapReady: loadedBuildingMode != null && buildingDemandRank[loadedBuildingMode] >= buildingDemandRank.map,
      requestMap: requestMapBuildings,
    } : null,
    serviceLabelSource,
    buildingReadError: buildingReadError || (recipientBuildingDemand && personalMapRead.error),
    retryBuildingRead: recipientBuildingDemand ? retryRecipientDetails : retryBuildingRead,
    buildingDetailReader,
    territoryRealtime,
    refetchAll: fetchAll,
    refetchSlices: fetchSlices,
    personalMapRead: recipientBuildingDemand && requestedRecipientBuildings.scope === 'none' ? undefined : personalMapRead,
    invalidateCalendarCache: clearCalendarWindows,
    deferBusinessRefresh,
    refreshCalendarParticipants,
    applyPlaceDeletionSignal,
    syncCreatedUnits,
    syncChangedBuildings,
    cards,
    buildings,
    visitHistories,
    serviceSessions,
    calendarEvents: navigationEvents ?? calendarEvents,
    cardBoundaries,
    notices,
    // 로그인했는데 아직 받기 시작도 안 했다면 '불러오는 중' 으로 본다.
    // 그래야 로그인 직후 한 프레임 동안 빈 화면이 그려지지 않는다.
    calendarScopeReady: !businessReadRequired && (loadedCalendarScope === calendarScope || navigationEvents !== undefined),
    calendarReadError,
    retryCalendarRead: refetchCalendar,
    loading: enabled ? (loading || !fetchStartedRef.current
      || (!settingsOnly && !error && (businessReadRequired || entryIncomplete && !entryScreenReady))) : false,
    error,
    assignLeaderToCard,
    setCardLeaders,
    setMultipleCardLeaders,
    toggleUserOnCard,
    startServiceSession,
    endServiceSession,
    assignCardToEventParticipant,
    assignCardsToEventParticipantsBulk,
    updateUnitStatus,
    quickLogVisit,
    toggleInvitationLeft,
    updateUnitFlags,
    undoLatestVisit,
    addVisitHistory,
    updateVisitHistory,
    deleteVisitHistory,
    createCard,
    createBuilding,
    createBuildingForPlacement,
    importBuildings,
    addUnitToBuilding,
    setBuildingAccess,
    deleteUnitFromBuilding,
    deleteBuilding,
    deleteBuildings,
    deleteCards,
    updateBuilding,
    setUnitsSurveyed,
    moveBuildingToCard,
    reassignBuildingsToCards,
    saveCardBoundary,
    deleteCardBoundary,
    restoreCardBoundaries,
    mergeCardBoundaries,
    undoMergeCardBoundaries,
    returnVisits,
    returnVisitLogs,
    createManualReturnVisit,
    toggleRegularVisit,
    addReturnVisitLog,
    updateReturnVisitLog,
    deleteReturnVisitLog,
    deleteReturnVisit,
    updateReturnVisitNickname,
    updateReturnVisitAddress,
    reassignReturnVisit,
    setRegularVisitor,
    toggleChinese,
    createCalendarEvent,
    createRepeatCalendarEvents,
    updateCalendarEvent,
    updateCalendarEventSeries,
    deleteCalendarEvent,
    deleteCalendarEventSeries,
    linkEventsToSeries,
    applyToEvent,
    applyToCartEvent,
    manageCartApplication,
    setCartTeamLeader,
    removeParticipantFromEvent,
    addParticipantToEvent,
    mergeDuplicateBuildings,
    createNotice,
    deleteNotice,
    specialPeriods,
    createSpecialPeriod,
    createTerritoryRegion,
    updateTerritoryRegion,
    moveTerritoryRegion,
    deleteTerritoryRegion,
    updateSpecialPeriod,
    deleteSpecialPeriod,
    getActiveSpecialPeriodIdForDate,
    // v2 신 배정 모델
    informalAssets,
    eventInformalAssignments: recipientInformalAssignments,
    eventRestaurantAssignments,
    informalGroups,
    createInformalPlace,
    updateInformalPlace,
    saveInformalShape,
    uploadInformalAsset,
    deleteInformalAsset,
    deleteInformalAssets,
    createInformalGroup,
    renameInformalGroup,
    deleteInformalGroup,
    moveAssetToGroup,
    moveAssetsToGroup,
    assignInformalToUser,
    removeInformalAssignment,
    assignRestaurantToUser,
    removeRestaurantAssignment,
    toggleBuildingRestaurant,
    removeRestaurantUnit,
    bulkSetRestaurantFlag,
    globalSettings,
    upsertGlobalSetting,
    // 식당봉사
    restaurantRequests,
    addRestaurantVisit,
    submitRestaurantRequest,
    updateRestaurantRequestMemo,
    approveRestaurantRequest,
    rejectRestaurantRequest,
    registerRestaurant,
  }
}
