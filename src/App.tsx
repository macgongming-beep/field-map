import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { calendarReadScope, calendarWindowEnabled } from './hooks/calendarReadScope'
import { useSettingsCalendarScope } from './hooks/useSettingsCalendarScope'
import { CalendarReadContext } from './hooks/CalendarReadContext'
import { RouteReadContext, TerritoryReadContext, routeSkipsTerritory } from './hooks/RouteReadContext'
import { routeStartupReadyEnabled } from './lib/routeStartupReadiness'
import { settingsOnlyRead } from './lib/settingsReadDemand'
import { recipientNavigationReadyEnabled, recipientSettingsReadyEnabled } from './lib/recipientNavigationReadiness'
import { isPersonalSettingsRoute } from './utils/personalSettingsRoute'
import { homeEventDetailId } from './lib/eventDetailNavigation'
import { Toast } from './components/Toast'
import { MeetingProvider } from './features/meetingNotes/MeetingProvider'
import { AppLoading, AppScreenReady } from './components/AppLoading'
import { AppUpdateNotice } from './components/AppUpdateNotice'
import { ConfirmDialog } from './components/ConfirmDialog'
import { MaintenanceNotice } from './components/MaintenanceNotice'
import { applyFontScale, loadFontScale } from './lib/fontScale'
import { PwaInstallBanner } from './components/PwaInstall'
import { PullToRefresh } from './components/PullToRefresh'
import { useStore } from './hooks/useStore'
import { buildingDemandForRoute, BuildingDetailContext, FullBuildingContext } from './hooks/buildingDemand'
import { ServiceLabelContext } from './hooks/useServiceLabels'
import { msg } from './lib/msg'
import { recentSessionsEnabled } from './hooks/serviceSessionReadScope'
import { useCalendarRealtime } from './hooks/useCalendarRealtime'
import { Sentry } from './lib/sentry'
import { SupersededReadError } from './hooks/supersededRead'
import { usePlaceDeletionRealtime } from './hooks/usePlaceDeletionRealtime'
import { useUnitCreationRealtime } from './hooks/useUnitCreationRealtime'
import { TerritoryRealtimeContext } from './hooks/territoryRealtimeContext'
import { useAuth } from './hooks/useAuth'
import { AuthContext } from './hooks/AuthContext'
import type { Role } from './types'
import type { AppLanguage } from './i18n'
import { isAppLanguage, setCurrentLang } from './i18n'
import { chooseAppScreen } from './utils/appScreen'
import { recipientPreviewEnabled } from './lib/recipientPreview'
import { recipientStoreEnabled } from './lib/recipientStore'
import { personalMapRetentionEnabled, personalMapTarget } from './lib/personalMapRetention'
import { recipientBuildingDemandEnabled, recipientBuildingScope } from './lib/recipientBuildingDemand'
import { recipientCardScopeEnabled } from './lib/recipientCardScope'
import { ScopedCardContext } from './hooks/useCardDirectory'
import { syncLanguageToServiceWorker } from './lib/swLanguage'
import './App.css'
import { GroupTerritoryContext } from './features/groupTerritory/context'
import { groupTerritoryEnabled, ownTerritoryGroup } from './features/groupTerritory/model'
import { serviceGroupOptions } from './features/groupService/model'
import { saveTerritoryGroups } from './features/groupTerritory/api'
import { createSharedModuleLoader } from './lib/sharedModuleLoader'
import type { ComponentProps } from 'react'

const DesktopApp = lazy(() =>
  import('./components/DesktopApp').then((module) => ({ default: module.DesktopApp }))
)
type HomeComponent = typeof import('./components/MobileHome').MobileHome
let readyMobileHome: HomeComponent | undefined
const loadMobileHome = createSharedModuleLoader(() =>
  import('./components/MobileHome').then((module) => {
    readyMobileHome = module.MobileHome
    return { default: module.MobileHome }
  })
)
const LazyMobileHome = lazy(loadMobileHome)
function MobileHome(props: ComponentProps<HomeComponent>) {
  // A resolved import should not suspend again; keep the chosen component stable after mount.
  const [Home] = useState(() => readyMobileHome ?? LazyMobileHome)
  return <Home {...props} />
}
const Login = lazy(() =>
  import('./components/Login').then((module) => ({ default: module.Login }))
)
const RecipientPreview = lazy(() => import('./components/RecipientPreview').then((module) => ({ default: module.RecipientPreview })))

const DESKTOP_MEDIA_QUERY = '(min-width: 980px)'
const ROLE_VALUES: Role[] = ['admin', 'leader', 'user']

function getInitialDesktopMode() {
  if (typeof window === 'undefined') return true
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches
}

function getViewModeStorageKey(userId: number) {
  return `chsViewMode:${userId}`
}

function getLanguageStorageKey(userId: number) {
  return `chsLanguage:${userId}`
}

function getTranslatePlaceNamesKey(userId: number) {
  return `chsTranslatePlace:${userId}`
}

function getInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'ko'
  const storedLanguage = window.localStorage.getItem('chsLanguage:guest')
  return isAppLanguage(storedLanguage) ? storedLanguage : 'ko'
}

function isRole(value: unknown): value is Role {
  return typeof value === 'string' && ROLE_VALUES.includes(value as Role)
}

function App() {
  // Keep this above the keyed session so login, role changes and navigation cannot replay startup.
  const [startup, setStartup] = useState(true)
  const finishStartup = useCallback(() => setStartup(false), [])
  const auth = useAuth()
  const location = useLocation()
  const recipient = Boolean(auth.user) && recipientStoreEnabled(auth.user!.role, location.pathname,
    location.search, import.meta.env.VITE_DEMO_MODE, import.meta.env.VITE_RECIPIENT_STORE_ENABLED)
  // A rename/role change must not reuse a narrow session snapshot or its pending reads.
  const sessionIdentity = recentSessionsEnabled() ? JSON.stringify([auth.user?.name, auth.user?.role]) : ''
  return <AuthContext.Provider value={auth}>
    <AppSession key={`${auth.user?.id ?? 'guest'}:${recipient ? 'recipient' : 'full'}:${sessionIdentity}`}
      auth={auth} recipientUser={recipient ? auth.user!.name : undefined} startup={startup} onScreenReady={finishStartup} />
  </AuthContext.Provider>
}

function AppSession({ auth, recipientUser, startup, onScreenReady }: {
  auth: ReturnType<typeof useAuth>; recipientUser?: string; startup: boolean; onScreenReady: () => void
}) {
  const location = useLocation()
  const { user, login, signup, logout, changePin, updateMyProfile, loading: authLoading, allUsers, fetchMyLoginLogs } = auth
  const actualRole: Role = user?.role ?? 'user'
  const recipientPreview = recipientPreviewEnabled(location.pathname, import.meta.env.VITE_DEMO_MODE)
  const storeEnabled = Boolean(user) && !recipientPreview
  const settingsOnly = settingsOnlyRead(location)
  const [mobileViewMode, setMobileViewMode] = useState<Role>(actualRole)
  const [language, setLanguage] = useState<AppLanguage>(getInitialLanguage)
  const [translatePlaceNames, setTranslatePlaceNames] = useState(false)

  // 컴포넌트 밖(이벤트 핸들러·모듈 상수)에서 t(currentLang(), ...) 로 부르는 코드가
  // 현재 언어를 알 수 있도록 i18n 모듈에 반영한다. 렌더 중에 바로 맞춰야
  // 첫 페인트부터 올바른 언어로 나온다.
  setCurrentLang(language)
  // 푸시 알림은 서비스 워커가 그린다 — 워커도 언어를 알아야 번역할 수 있다
  syncLanguageToServiceWorker(language)
  const [isDesktop, setIsDesktop] = useState<boolean>(getInitialDesktopMode)
  useEffect(() => {
    if (authLoading || !user || user.role !== 'user' || isDesktop || recipientPreview || location.pathname !== '/') return
    // Fetch code during the existing data wait, without mounting any consumers.
    void loadMobileHome().catch(() => {})
  }, [authLoading, user, isDesktop, recipientPreview, location.pathname])
  const [calendarDemand, setCalendarDemand] = useState({ month: '', full: false })
  const selectCalendarDemand = useCallback((month: string, full: boolean) => {
    setCalendarDemand(previous => previous.month === month && previous.full === full ? previous : { month, full })
  }, [])
  const windowedCalendar = calendarWindowEnabled()
  const requestedScope = calendarReadScope(location.pathname, location.search, calendarDemand.month, calendarDemand.full, windowedCalendar ? 'true' : 'false', undefined, actualRole, user?.name)
  const homeScope = calendarReadScope('/', '', '', false, windowedCalendar ? 'true' : 'false', undefined, actualRole, user?.name)
  const calendarScope = useSettingsCalendarScope(requestedScope, location.pathname, location.search, homeScope, windowedCalendar)
  const personalMap = useMemo(() => {
    const kind = personalMapTarget(location.pathname, location.search)
    return recipientUser && personalMapRetentionEnabled() && kind
      ? { key: `${location.key}:${location.search}`, kind } : undefined
  }, [recipientUser, location.pathname, location.search, location.key])
  const recipientBuildings = recipientBuildingDemandEnabled(actualRole, Boolean(recipientUser))
    ? { scope: recipientBuildingScope(location.pathname, location.search, isDesktop), entry: `${location.key}:${location.pathname}:${location.search}` } : undefined

  const {
    entryRead, buildingScopeReady, territoryScopeReady, requestTerritory, buildingReadError, retryBuildingRead, buildingDetailReader, fullBuildingReader, serviceLabelSource, recipientBaseReady,
    calendarScopeReady, calendarReadError, retryCalendarRead, invalidateCalendarCache, refreshCalendarParticipants, deferBusinessRefresh,
    personalMapRead, cards,
    buildings,
    visitHistories,
    serviceSessions,
    calendarEvents,
    cardBoundaries,
    notices,
    loading,
    error,
    setCardLeaders,
    setMultipleCardLeaders,
    toggleUserOnCard,
    startServiceSession,
    endServiceSession,
    updateUnitStatus,
    quickLogVisit,
    toggleInvitationLeft,
    updateUnitFlags,
    undoLatestVisit,
    addVisitHistory,
    updateVisitHistory,
    deleteVisitHistory,
    createCard,
    createTerritoryRegion,
    createInformalPlace,
    updateInformalPlace,
    saveInformalShape,
    updateTerritoryRegion,
    moveTerritoryRegion,
    deleteTerritoryRegion,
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
    reassignReturnVisit,
    updateReturnVisitNickname,
    updateReturnVisitAddress,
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
    assignCardToEventParticipant,
    assignCardsToEventParticipantsBulk,
    createNotice,
    deleteNotice,
    specialPeriods,
    createSpecialPeriod,
    updateSpecialPeriod,
    deleteSpecialPeriod,
    refetchAll,
    refetchSlices,
    applyPlaceDeletionSignal,
    syncCreatedUnits,
    territoryRealtime,
    // v2 신 배정 모델
    informalAssets,
    eventInformalAssignments,
    eventRestaurantAssignments,
    informalGroups,
    globalSettings,
    upsertGlobalSetting,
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
    restaurantRequests,
    addRestaurantVisit,
    submitRestaurantRequest,
    updateRestaurantRequestMemo,
    registerRestaurant,
    approveRestaurantRequest,
    rejectRestaurantRequest,
  } = useStore(storeEnabled, actualRole, recipientUser, calendarScope, user?.name,
    buildingDemandForRoute(actualRole, location.pathname, location.search, isDesktop, mobileViewMode), personalMap, recipientBuildings,
    { pathname: location.pathname, search: location.search, desktop: isDesktop })

  const requestEntry = entryRead?.request
  const requestTerritoryWithEntry = useCallback(() => {
    requestEntry?.()
    requestTerritory?.()
  }, [requestEntry, requestTerritory])
  const fullEntryReader = fullBuildingReader && entryRead ? {
    ...fullBuildingReader,
    ready: entryRead.detailsReady && fullBuildingReader.ready,
    mapReady: entryRead.detailsReady && fullBuildingReader.mapReady,
    error: entryRead.error || fullBuildingReader.error,
    request: () => { requestEntry?.(); fullBuildingReader.request() },
    requestMap: () => { requestEntry?.(); fullBuildingReader.requestMap() },
    retry: entryRead.detailsReady ? fullBuildingReader.retry : entryRead.retry,
  } : fullBuildingReader

  // Phase 2: 캘린더/배정 Realtime → calendar slice만 refetch
  // (useUserChats가 이 책임을 갖고 있었으나 전체 fetchAll 호출하던 증폭점 제거)
  useCalendarRealtime((updatedEventIds, reason) => {
    void refetchSlices(['calendar'], { triggeredBy: reason === 'connection-ready' ? 'realtime:calendar-ready' : 'realtime:calendar', updatedEventIds }).catch(error => {
      if (!(error instanceof SupersededReadError)) Sentry.captureException(error)
      console.warn('[calendar realtime] sync failed:', error)
    })
  }, { enabled: storeEnabled, invalidate: invalidateCalendarCache,
    onParticipants: ids => {
      void refreshCalendarParticipants(ids, true).catch(error => {
        if (!(error instanceof SupersededReadError)) Sentry.captureException(error)
        console.warn('[calendar participants realtime] sync failed:', error)
      })
    },
  })   // 로그인 전에는 웹소켓을 열지 않는다

  // 다른 사용자가 장소 삭제를 승인해도 전체 화면을 새로고침하지 않는다.
  // 삭제로 함께 바뀌는 구역 자료만 백그라운드에서 다시 받아 현재 화면을 유지한다.
  const recoverDeletedPlaces = useCallback(() => refetchSlices(
    ['buildings', 'cards', 'visits', 'returnVisits', 'resources'],
    { triggeredBy: 'realtime:place-deletion-recovery' },
  ), [refetchSlices])
  usePlaceDeletionRealtime(signal => {
    if (deferBusinessRefresh()) return
    return applyPlaceDeletionSignal(signal)
  }, {
    enabled: storeEnabled,
    onRecover: () => {
      void recoverDeletedPlaces().catch((error) => {
      console.warn('[place deletion realtime] sync failed:', error)
      })
    },
  })

  // 다른 봉사자가 세대를 추가하면 해당 행만 받아 현재 건물에 붙인다.
  const recoverCreatedUnits = useCallback(async () => {
    try {
      await refetchSlices(['buildings', 'cards'], { triggeredBy: 'realtime:unit-created-recovery' })
    } catch (error) {
      if (!(error instanceof SupersededReadError)) Sentry.captureException(error, {
        tags: { read_source: 'unit-created-recovery' },
      })
      console.warn('[unit creation realtime] recovery failed:', error)
    }
  }, [refetchSlices])
  useUnitCreationRealtime((unitIds) => {
    if (deferBusinessRefresh()) return
    void syncCreatedUnits(unitIds).catch((error) => {
      console.warn('[unit creation realtime] sync failed:', error)
      void recoverCreatedUnits()
    })
  }, {
    enabled: storeEnabled && !(import.meta.env.VITE_TERRITORY_REALTIME_ENABLED === 'true'
      && (location.pathname === '/map' || (location.pathname === '/zone' && new URLSearchParams(location.search).get('view') === 'map'))),
    onRecover: () => { void recoverCreatedUnits() },
  })

  // 승인된 활성 인도자·관리자만 배정 후보로 노출한다.
  // 탈퇴 처리는 감사 이력을 위해 행을 비활성화해 보존하므로 역할만 보면 옛 이름이 다시 나타난다.
  const leaderNames = allUsers
    .filter((u) =>
      (u.role === 'leader' || u.role === 'admin')
      && u.isActive !== false
      && (u.approvalStatus ?? 'approved') === 'approved',
    )
    .map((u) => u.name)
    .sort((a, b) => a.localeCompare(b, 'ko'))

  // 로그인한 사람의 글씨 크기를 화면에 건다.
  // ⚠ 사람이 바뀌면 다시 불러야 한다 — 한 기기를 나눠 쓰면 앞사람 설정이 남는다.
  // ⚠ `useLayoutEffect` 다. 보통 effect 면 **앞사람 크기로 한 번 그려졌다가 바뀌어**
  //   화면이 튄다 (리뷰에서 잡혔다). 그리기 전에 맞춘다.
  useLayoutEffect(() => {
    applyFontScale(loadFontScale(user?.id))
  }, [user?.id])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY)
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 미디어쿼리 초기값 동기화(의도적)
    setIsDesktop(mediaQuery.matches)
    mediaQuery.addEventListener('change', onChange)
    return () => mediaQuery.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!user) return
    if (actualRole !== 'admin') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 역할에서 뷰모드 동기화(의도적)
      setMobileViewMode(actualRole)
      return
    }

    const storedViewMode = window.localStorage.getItem(getViewModeStorageKey(user.id))
    setMobileViewMode(isRole(storedViewMode) ? storedViewMode : 'admin')
  }, [actualRole, user])

  useEffect(() => {
    if (!user) return
    const storedLanguage = window.localStorage.getItem(getLanguageStorageKey(user.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage에서 언어 초기화(의도적)
    setLanguage(isAppLanguage(storedLanguage) ? storedLanguage : 'ko')
    const storedTranslate = window.localStorage.getItem(getTranslatePlaceNamesKey(user.id))
    setTranslatePlaceNames(storedTranslate === 'true')
  }, [user])

  const handleChangeTranslatePlaceNames = (enabled: boolean) => {
    setTranslatePlaceNames(enabled)
    if (user) window.localStorage.setItem(getTranslatePlaceNamesKey(user.id), String(enabled))
  }

  const handleChangeViewMode = (role: Role) => {
    setMobileViewMode(role)
    if (user && actualRole === 'admin') {
      window.localStorage.setItem(getViewModeStorageKey(user.id), role)
    }
  }

  const handleChangeLanguage = (nextLanguage: AppLanguage) => {
    setLanguage(nextLanguage)
    if (user) {
      window.localStorage.setItem(getLanguageStorageKey(user.id), nextLanguage)
    } else {
      window.localStorage.setItem('chsLanguage:guest', nextLanguage)
    }
  }

  // 0173: a volunteer's mobile home, month view and 나의 봉사 open once the non-territory part
  // of the first snapshot is in; personal territory keeps loading. Event details wait behind
  // TerritoryReadGate and 나의 봉사 tools behind FullBuildingGate; other routes keep the full wait.
  const recipientSettings = Boolean(recipientUser) && recipientNavigationReadyEnabled()
    && isPersonalSettingsRoute(location.pathname, location.search)
  // Personal settings use authenticated profile/local preferences, not the shared
  // territory snapshot. Other routes must still wait for their own complete data.
  const independentSettings = settingsOnly || (recipientSettings && recipientSettingsReadyEnabled())
  const recipientEarlyRoute = Boolean(recipientUser) && (recipientSettings || (!isDesktop
    && (((location.pathname === '/' || location.pathname === '/territory') && !location.search) || location.pathname === '/calendar')))
  const storeLoading = loading && !independentSettings && !entryRead?.screenReady && !(recipientBaseReady && recipientEarlyRoute)
  const screenError = independentSettings || entryRead?.screenReady ? null : error
  // 무엇을 그릴지는 utils/appScreen 이 정한다 (순서가 미묘해 시험을 붙였다).
  const screen = chooseAppScreen({ user, authLoading, loading: recipientPreview ? false : storeLoading, error: recipientPreview ? null : screenError })

  if (screen === 'login') {
    return (
      <>
        <Toast />
        <ConfirmDialog />
        <Suspense
          fallback={
            <AppLoading kind="login" startup={startup} />
          }
        >
          <Login
            language={language}
            onChangeLanguage={handleChangeLanguage}
            onLogin={login}
            loginRetryHintFor={auth.loginRetryHintFor}
            onSignup={signup}
          />
          <AppScreenReady onReady={onScreenReady} />
        </Suspense>
      </>
    )
  }

  if (screen === 'loading') {
    return (
      <AppLoading startup={startup} />
    )
  }


  if (screenError && !recipientPreview) {
    return (
      <AppLoading failed startup={startup} />
    )
  }

  // 여기 오면 screen === 'app' 이라 user 가 있다. 타입이 그걸 모르므로 한 줄 둔다.
  if (!user) return null

  if (recipientPreview) return <><Toast /><AppUpdateNotice /><Suspense fallback={<AppLoading kind="screen" startup={startup} />}>
    <RecipientPreview key={user.id} userName={user.name} />
    <AppScreenReady onReady={onScreenReady} />
  </Suspense></>

  // Full consumers must never render historical statistics from a home window.
  // Home detail owns CalendarReadGate too: keep its editor mounted while loading history.
  const homeCalendarDetail = !isDesktop && homeEventDetailId(location.pathname, location.search) !== null
  const needsBuildings = buildingScopeReady === false
  // The mobile month view renders from events alone. Territory data keeps loading;
  // its detail and assignment editors wait behind TerritoryReadGate instead.
  const routeNeedsBuildings = needsBuildings && !settingsOnly && !entryRead?.screenReady && !routeSkipsTerritory(isDesktop, location.pathname) && !recipientEarlyRoute
  const needsCalendar = !settingsOnly && !recipientSettings && windowedCalendar && location.pathname !== '/calendar' && !homeCalendarDetail && !calendarScopeReady
  const needsPersonalMap = personalMapRead?.ready === false
  const startupNeedsBuildings = !settingsOnly && !entryRead?.screenReady && (routeStartupReadyEnabled() ? routeNeedsBuildings : needsBuildings && !recipientEarlyRoute)
  if (startup && startupNeedsBuildings) {
    return buildingReadError
      ? <div role="alert"><AppScreenReady onReady={onScreenReady} />{msg('자료를 불러오지 못했습니다.')}<button type="button" onClick={() => { void retryBuildingRead().catch(() => {}) }}>{msg('다시 시도')}</button></div>
      : <AppLoading startup={startup} />
  }
  if (startup && needsCalendar) {
    return calendarReadError
      ? <div role="alert"><AppScreenReady onReady={onScreenReady} />자료를 불러오지 못했습니다.<button type="button" onClick={() => { void retryCalendarRead().catch(() => {}) }}>다시 시도</button></div>
      : <AppLoading startup={startup} />
  }

  return (
    <>
      <Toast />
      <ConfirmDialog />
      <AppUpdateNotice />
      {/* 점검 공지 — 관리자가 app_settings 로 켜고 끈다 (배포 없이).
          ⚠ 이 팝업이 보인다는 것 자체가 '헤더를 보내는 새 버전' 이라는 뜻이다. */}
      <MaintenanceNotice userId={user.id} language={language} />
      <PwaInstallBanner language={language} />
      <MeetingProvider key={user.id} userId={user.id} canManage={user.role === 'admin' || user.role === 'developer'} language={language}>
      <GroupTerritoryContext.Provider value={{
        enabled: groupTerritoryEnabled() && actualRole !== 'user',
        groups: groupTerritoryEnabled() ? serviceGroupOptions(globalSettings, language) : [],
        ownCode: groupTerritoryEnabled() ? ownTerritoryGroup(serviceGroupOptions(globalSettings, language), allUsers.find(member => member.id === user.id)?.groupName) : null,
        canManage: actualRole === 'admin' || actualRole === 'developer',
        save: async (code, targets, action) => {
          try { await saveTerritoryGroups(code, targets, action) }
          catch (error) {
            await refetchSlices(['cards'], { triggeredBy: 'mutation:group-territory-recovery' }).catch(() => {})
            throw error
          }
          await refetchSlices(['cards'], { triggeredBy: 'mutation:group-territory' })
        },
      }}>
      {/* 지도 화면에서는 바텀시트 드래그와 충돌하므로 비활성화 */}
      {location.pathname !== '/map' && <PullToRefresh onRefresh={refetchAll} />}
      <Suspense
        fallback={
          <AppLoading kind="screen" startup={startup} />
        }
      >
        <ScopedCardContext.Provider value={recipientCardScopeEnabled(actualRole, Boolean(recipientUser))}>
        <BuildingDetailContext.Provider value={buildingDetailReader ?? null}>
        <FullBuildingContext.Provider value={fullEntryReader ?? null}>
        <ServiceLabelContext.Provider value={serviceLabelSource}>
        <TerritoryRealtimeContext.Provider value={territoryRealtime}>
        <CalendarReadContext.Provider value={windowedCalendar ? {
          ...calendarDemand, ready: calendarScopeReady, error: calendarReadError, select: selectCalendarDemand,
          retry: () => { void retryCalendarRead().catch(() => {}) },
        } : null}>
        <RouteReadContext.Provider value={{
          ready: !routeNeedsBuildings && !needsCalendar && !needsPersonalMap,
          error: routeNeedsBuildings ? buildingReadError : needsPersonalMap ? personalMapRead.error : needsCalendar && calendarReadError,
          retry: () => { if (routeNeedsBuildings) void retryBuildingRead().catch(() => {}); else if (needsPersonalMap) personalMapRead.retry(); else void retryCalendarRead().catch(() => {}) },
        }}>
        <TerritoryReadContext.Provider value={{
          request: requestEntry || requestTerritory ? requestTerritoryWithEntry : undefined,
          ready: (entryRead?.detailsReady ?? true) && (territoryScopeReady ?? !needsBuildings),
          error: entryRead?.error || (!(territoryScopeReady ?? !needsBuildings) && buildingReadError),
          retry: () => { void (entryRead && !entryRead.detailsReady ? entryRead.retry() : retryBuildingRead()).catch(() => {}) },
        }}>
        {isDesktop ? (
          <DesktopApp
            language={language}
            onChangeLanguage={handleChangeLanguage}
            leaderNames={leaderNames}
            buildings={buildings}
            calendarEvents={calendarEvents}
            cards={cards}
            cardBoundaries={cardBoundaries}
            currentVisitor={user.name}
            currentUserId={user.id}
            actualRole={actualRole}
            viewMode={mobileViewMode}
            notices={notices}
            serviceSessions={serviceSessions}
            currentUser={user}
            onChangePin={changePin}
            onUpdateMyProfile={updateMyProfile}
            onFetchMyLoginLogs={fetchMyLoginLogs}
            onAddUnit={addUnitToBuilding}
            onApplyToEvent={applyToEvent}
            onApplyToCartEvent={applyToCartEvent}
            onManageCartApplication={manageCartApplication}
            onSetCartTeamLeader={setCartTeamLeader}
            onSetCardLeaders={setCardLeaders}
            onSetMultipleCardLeaders={setMultipleCardLeaders}
            onAssignCardToEventParticipant={assignCardToEventParticipant}
            onAssignCardsToEventParticipantsBulk={assignCardsToEventParticipantsBulk}
            onCreateCalendarEvent={createCalendarEvent}
            onCreateRepeatCalendarEvents={createRepeatCalendarEvents}
            onUpdateCalendarEvent={updateCalendarEvent}
            onUpdateCalendarEventSeries={updateCalendarEventSeries}
            onDeleteCalendarEvent={deleteCalendarEvent}
            onDeleteCalendarEventSeries={deleteCalendarEventSeries}
            onLinkEventsToSeries={linkEventsToSeries}
            onCreateCard={createCard}
            onCreateInformalPlace={createInformalPlace}
            onUpdateInformalPlace={updateInformalPlace}
            onSaveInformalShape={saveInformalShape}
            onCreateTerritoryRegion={createTerritoryRegion}
            onDeleteTerritoryRegion={deleteTerritoryRegion}
            onMoveTerritoryRegion={moveTerritoryRegion}
            onUpdateTerritoryRegion={updateTerritoryRegion}
            onCreateBuilding={createBuilding}
            onImportBuildings={importBuildings}
            onCreateNotice={createNotice}
            onCreateSpecialPeriod={createSpecialPeriod}
            onUpdateSpecialPeriod={updateSpecialPeriod}
            onDeleteBuilding={deleteBuilding}
            onDeleteBuildings={deleteBuildings}
            onDeleteCards={deleteCards}
            onMergeDuplicateBuildings={mergeDuplicateBuildings}
            onUpdateBuilding={updateBuilding}
              onSetUnitsSurveyed={setUnitsSurveyed}
            onMoveBuildingToCard={moveBuildingToCard}
            onReassignBuildingsToCards={reassignBuildingsToCards}
            onDeleteSpecialPeriod={deleteSpecialPeriod}
            specialPeriods={specialPeriods}
            onDeleteCardBoundary={deleteCardBoundary}
            onDeleteNotice={deleteNotice}
            onDeleteUnit={deleteUnitFromBuilding}
            allUsers={allUsers}
            returnVisits={returnVisits}
            returnVisitLogs={returnVisitLogs}
            onAddReturnVisitLog={addReturnVisitLog}
            onRemoveParticipantFromEvent={removeParticipantFromEvent}
            onAddParticipantToEvent={addParticipantToEvent}
            onToggleRegularVisit={toggleRegularVisit}
            onSetRegularVisitor={setRegularVisitor}
            onDeleteReturnVisit={deleteReturnVisit}
            onReassignReturnVisit={reassignReturnVisit}
            onToggleChinese={toggleChinese}
            onToggleUser={toggleUserOnCard}
            onStartServiceSession={startServiceSession}
            onEndServiceSession={endServiceSession}
            onUndoLatestVisit={undoLatestVisit}
            onAddVisitHistory={addVisitHistory}
            onUpdateVisitHistory={updateVisitHistory}
            onDeleteVisitHistory={deleteVisitHistory}
            onUpdateUnitStatus={updateUnitStatus}
            onQuickLogVisit={quickLogVisit}
            onToggleInvitationLeft={toggleInvitationLeft}
            onUpdateUnitFlags={updateUnitFlags}
            onSaveCardBoundary={saveCardBoundary}
            onRestoreCardBoundaries={restoreCardBoundaries}
            onMergeCardBoundaries={mergeCardBoundaries}
            onUndoMergeCardBoundaries={undoMergeCardBoundaries}
            visitHistories={visitHistories}
            onChangeViewMode={handleChangeViewMode}
            onLogout={logout}
            informalAssets={informalAssets}
            eventInformalAssignments={eventInformalAssignments}
            eventRestaurantAssignments={eventRestaurantAssignments}
            informalGroups={informalGroups}
            onUploadInformalAsset={uploadInformalAsset}
            onDeleteInformalAsset={deleteInformalAsset}
            onDeleteInformalAssets={deleteInformalAssets}
            onCreateInformalGroup={createInformalGroup}
            onRenameInformalGroup={renameInformalGroup}
            onDeleteInformalGroup={deleteInformalGroup}
            onMoveAssetToGroup={moveAssetToGroup}
            onMoveAssetsToGroup={moveAssetsToGroup}
            onAssignInformalToUser={assignInformalToUser}
            onRemoveInformalAssignment={removeInformalAssignment}
            onAssignRestaurantToUser={assignRestaurantToUser}
            onRemoveRestaurantAssignment={removeRestaurantAssignment}
            onToggleBuildingRestaurant={toggleBuildingRestaurant}
            onRemoveRestaurantUnit={removeRestaurantUnit}
            onBulkSetRestaurant={bulkSetRestaurantFlag}
            restaurantRequests={restaurantRequests}
            globalSettings={globalSettings}
            onUpsertGlobalSetting={upsertGlobalSetting}
            onPlaceDeleted={applyPlaceDeletionSignal}
            onRegisterRestaurant={registerRestaurant}
            onApproveRestaurantRequest={approveRestaurantRequest}
            onRejectRestaurantRequest={rejectRestaurantRequest}
          />
        ) : (
          <div className="mobile-shell-host">
            <MobileHome
              leaderNames={leaderNames}
              buildings={buildings}
              calendarEvents={calendarEvents}
              cardBoundaries={cardBoundaries}
              cards={cards}
              currentVisitor={user.name}
              currentUser={user}
              language={language}
              translatePlaceNames={translatePlaceNames}
              onChangeTranslatePlaceNames={handleChangeTranslatePlaceNames}
              actualRole={actualRole}
              viewMode={mobileViewMode}
              notices={notices}
              serviceSessions={serviceSessions}
              onChangeViewMode={handleChangeViewMode}
              onChangeLanguage={handleChangeLanguage}
              onSetCardLeaders={setCardLeaders}
              allUsers={allUsers}
              onChangePin={changePin}
              onUpdateMyProfile={updateMyProfile}
              onFetchMyLoginLogs={fetchMyLoginLogs}
              onApplyToEvent={applyToEvent}
              onApplyToCartEvent={applyToCartEvent}
              onManageCartApplication={manageCartApplication}
              onSetCartTeamLeader={setCartTeamLeader}
              onAddParticipantToEvent={addParticipantToEvent}
              onRemoveParticipantFromEvent={removeParticipantFromEvent}
              onCreateCalendarEvent={createCalendarEvent}
              onCreateRepeatCalendarEvents={createRepeatCalendarEvents}
              onDeleteCalendarEvent={deleteCalendarEvent}
              onUpdateCalendarEvent={updateCalendarEvent}
              onUpdateCalendarEventSeries={updateCalendarEventSeries}
              onDeleteCalendarEventSeries={deleteCalendarEventSeries}
              onCreateNotice={createNotice}
              onDeleteNotice={deleteNotice}
              onAddUnit={addUnitToBuilding}
              onSetBuildingAccess={setBuildingAccess}
              onCreateBuilding={createBuildingForPlacement}
              onDeleteBuilding={deleteBuilding}
              onUpdateBuilding={updateBuilding}
              onSetUnitsSurveyed={setUnitsSurveyed}
              onDeleteUnit={deleteUnitFromBuilding}
              onToggleUser={toggleUserOnCard}
              onEndServiceSession={endServiceSession}
              onAssignCardToEventParticipant={assignCardToEventParticipant}
              onAssignCardsToEventParticipantsBulk={assignCardsToEventParticipantsBulk}
              returnVisits={returnVisits}
              returnVisitLogs={returnVisitLogs}
              onCreateManualReturnVisit={createManualReturnVisit}
              onToggleRegularVisit={toggleRegularVisit}
              onAddReturnVisitLog={addReturnVisitLog}
              onUpdateReturnVisitLog={updateReturnVisitLog}
              onDeleteReturnVisitLog={deleteReturnVisitLog}
              onDeleteReturnVisit={deleteReturnVisit}
              onReassignReturnVisit={reassignReturnVisit}
              onUpdateReturnVisitNickname={updateReturnVisitNickname}
              onUpdateReturnVisitAddress={updateReturnVisitAddress}
              onToggleChinese={toggleChinese}
              onUndoLatestVisit={undoLatestVisit}
              onUpdateVisitHistory={updateVisitHistory}
              onDeleteVisitHistory={deleteVisitHistory}
              onUpdateUnitStatus={updateUnitStatus}
              onQuickLogVisit={quickLogVisit}
              onUpdateUnitFlags={updateUnitFlags}
              onRemoveRestaurantUnit={removeRestaurantUnit}
              onToggleInvitationLeft={toggleInvitationLeft}
              onLogout={logout}
              visitHistories={visitHistories}
              specialPeriods={specialPeriods}
              onCreateSpecialPeriod={createSpecialPeriod}
              onUpdateSpecialPeriod={updateSpecialPeriod}
              onDeleteSpecialPeriod={deleteSpecialPeriod}
              informalAssets={informalAssets}
              eventInformalAssignments={eventInformalAssignments}
              eventRestaurantAssignments={eventRestaurantAssignments}
              informalGroups={informalGroups}
              onUploadInformalAsset={uploadInformalAsset}
              onDeleteInformalAsset={deleteInformalAsset}
              onDeleteInformalAssets={deleteInformalAssets}
              onCreateInformalGroup={createInformalGroup}
              onCreateInformalPlace={createInformalPlace}
              onUpdateInformalPlace={updateInformalPlace}
              onRenameInformalGroup={renameInformalGroup}
              onDeleteInformalGroup={deleteInformalGroup}
              onMoveAssetToGroup={moveAssetToGroup}
              onMoveAssetsToGroup={moveAssetsToGroup}
              onAssignInformalToUser={assignInformalToUser}
              onRemoveInformalAssignment={removeInformalAssignment}
              onAssignRestaurantToUser={assignRestaurantToUser}
              onRemoveRestaurantAssignment={removeRestaurantAssignment}
              onToggleBuildingRestaurant={toggleBuildingRestaurant}
              onSetRegularVisitor={setRegularVisitor}
              restaurantRequests={restaurantRequests}
              globalSettings={globalSettings}
              onUpsertGlobalSetting={upsertGlobalSetting}
              onPlaceDeleted={applyPlaceDeletionSignal}
              onAddRestaurantVisit={addRestaurantVisit}
              onSubmitRestaurantRequest={submitRestaurantRequest}
              onUpdateRestaurantRequestMemo={updateRestaurantRequestMemo}
              onRegisterRestaurant={registerRestaurant}
              onApproveRestaurantRequest={approveRestaurantRequest}
              onRejectRestaurantRequest={rejectRestaurantRequest}
            />
          </div>
        )}
        </TerritoryReadContext.Provider>
        </RouteReadContext.Provider>
        </CalendarReadContext.Provider>
        </TerritoryRealtimeContext.Provider>
        </ServiceLabelContext.Provider>
        </FullBuildingContext.Provider>
        </BuildingDetailContext.Provider>
        </ScopedCardContext.Provider>
        {!(routeStartupReadyEnabled() ? routeNeedsBuildings : needsBuildings) && !needsCalendar && <AppScreenReady onReady={onScreenReady} />}
      </Suspense>
      </GroupTerritoryContext.Provider>
      </MeetingProvider>
    </>
  )
}

export default App
