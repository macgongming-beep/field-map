# 0190: Early home navigation waits behind recipient territory work

Date: 2026-11-30 (Asia/Seoul)
Status: diagnosis only; user requested keeping production unchanged.

## Report and Previous Verification Gap

After 0189, the user reported fast home rendering but slow Calendar, My Service,
and Settings, including administrator "volunteer view" on PC and iPhone.
The earlier role-switch comparison waited for every request to settle before
navigation. It did not test navigation during the newly visible early home.
That comparison must not be used to dismiss this report as non-regression.

## Reproduction Boundaries

- Compare the exact archived production sources and build flags before and after
  0189, substituting only the real demo DB URL/public key. DEMO_MODE stays false.
- Before: `dpl_Evczn9SgUZU9Jr8pLChgfaFieDje` source.
- After: `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo` source.
- Chromium, 390x844 and 1440x844; demo administrator switched to volunteer view.
- Real tab buttons, fresh reload before each destination. Click as soon as home
  is visible and the boot overlay is gone, without waiting for background work.
- Inject 150ms per demo API request and another 5s per buildings request, including
  lightweight building-ID checks. These are diagnostic delays, not production
  latency measurements or estimates of mobile network performance.
- Production hosts and business writes are rejected; automatic session closure
  is intercepted. Authentication bookkeeping is allowed. Service workers and
  external services are blocked. This does not reproduce an installed iPhone PWA.

## Paired Samples

Times are seconds. "Next screen" is measured from the navigation click, not from
reload. Request counts include reload and all work drained after the destination
appears, not just requests started by that click.

| Layout / destination | Before home | Before next screen | After home | After next screen | Requests before / after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mobile Calendar | 6.76 | 0.32 | 1.39 | 5.42 | 50 / 50 |
| Mobile My Service | 7.33 | 0.40 | 1.36 | 5.84 | 50 / 50 |
| Mobile Settings | 6.65 | 0.07 | 1.37 | 5.34 | 36 / 37 |
| Desktop Calendar | 7.43 | 0.83 | 6.92 | 0.31 | 50 / 50 |
| Desktop My Service | 7.41 | 0.31 | 7.41 | 0.32 | 49 / 49 |
| Desktop Settings | 7.43 | 0.06 | 6.91 | 0.08 | 37 / 37 |

The extra mobile Settings request is an app_settings read after a remount, not a
second full territory read. Counts alone do not explain the perceived regression.

On mobile, the old boot overlay hid the initial wait. The new home is usable
earlier, but destination reads still depend on unfinished work. This is a real
interaction regression exposed by early home, even though the total work did not
increase materially in these isolated-navigation samples.

The wide desktop home still waits for the initial snapshot; this particular
home-then-click test does not reproduce a new desktop delay. Administrator role
switching recreates AppSession on both layouts and still waits for the new
recipient snapshot on Settings (about 6.4s in the separate delayed-buildings run).

An additional current-build sequence navigated immediately after each screen
appeared, without draining its background requests:

| Transition | Mobile | Desktop |
| --- | ---: | ---: |
| Calendar -> My Service, calendar reconciliation still pending | 6.35s | 6.37s |
| My Service -> Settings, initial snapshot already complete | 0.05s | 0.05s |
| Settings -> cached Home | 0.06s | 0.06s |
| Home -> cached Calendar | 0.05s | 0.06s |

Thus the shared queue also reproduces a desktop navigation stall. This chained
sequence was not compared against the old build, so it establishes the current
bottleneck, not a newly introduced desktop regression. No uncaught browser errors
or unexpected business writes occurred in the paired or chained runs.

## Confirmed Causes

1. `useStore.fetchSlices` puts recipient work on one `recipientQueue`. A navigation
   calendar read cannot start until the initial buildings/cards/history/session
   snapshot finishes. In the mobile Calendar trace, its month query began about
   6.46s after the first API request, after buildings ended at 6.20s and dependent
   reads ended at 6.46s. The visible home had already been available for seconds.
2. Navigation is more than a calendar read. After publishing the calendar, the
   same queued task verifies recipient card scope, checks changed buildings and
   boundaries, and refreshes card summaries. The next uncached screen must wait
   behind this remaining work even when the previous screen has already appeared.
3. `AppSession.recipientEarlyRoute` excludes Settings and all desktop routes.
   Settings therefore falls back to global loading until the initial snapshot
   completes. It also shares the general calendar/territory readiness conditions,
   despite not displaying those data. Retaining its previous calendar scope avoids
   a new query but does not remove a wait for an already-pending query.
4. Calendar cache is not generally broken. Pending invalidating reads block reuse
   deliberately. Also, this date's home window starts November 16, whereas the
   month view needs November 1 onward: home does not cover the requested month.
   My Service needs personal assignments beyond that home window. Neither can
   safely be declared complete just because home rendered.

Code anchors: `src/hooks/useStore.ts` recipient queue / navigation effect;
`src/App.tsx` recipientEarlyRoute / storeLoading / routeNeedsBuildings / needsCalendar;
`src/hooks/useSettingsCalendarScope.ts`; `src/hooks/calendarReadScope.ts`.
The production App has role-preview integration not present identically on this
branch; any implementation must preserve that exact integration.

## Next Change, Not Yet Implemented

1. Give personal Settings a readiness contract based on its actual dependencies.
   Do not wait for unrelated calendar/building/history loads; preserve auth,
   profile/security checks and the role/identity session reset.
2. Separate visible calendar reads from recipient territory reconciliation.
   Start the current screen's missing event read without waiting behind buildings.
   Keep scope/version/identity checks and complete assignment checks. Do not simply
   remove the queue: its serialization protects mutations and territory ownership.
3. Reuse a complete valid display snapshot immediately, while territory-dependent
   maps/editors remain gated until their required scope has been verified. Coalesce
   obsolete navigation-only work separately from save/cancel/assignment refreshes;
   never acknowledge those writes using a read that started before the write.
4. Add tests for early home -> each destination; Calendar -> My Service while the
   first reconciliation is pending; Settings during startup/role switch; logout;
   failed reads; cancellation/reassignment during those transitions. Assert both
   correct data and when the critical request starts, not only eventual completion.

No app code, production flags, DB records, or deployments changed in this audit.
Raw request timestamps and screenshots are local ignored evidence under
`backups/role-switch-20261130/`: `result.json`, `early-navigation.json`,
`early-navigation-chain.json`, and the corresponding measurement scripts.
