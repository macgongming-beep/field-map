# 0187: Route-ready startup and recipient territory failure isolation

Date: 2026-11-30 (Asia/Seoul)
Status: demo validation; production approval is separate.

Follow-up: the user approved both architecture stages for production; the reviewed
integration and deployment are recorded in [0189](0189-production-route-startup-personal-map.md).

## Scope

Stage 1 of the 0186 architecture audit. This is a readiness/error-boundary fix,
not a new cache, query-plan rewrite, or request-volume optimization.

- App startup and `AppScreenReady` now use the same route-level building requirement.
  The boot DOM must disappear once an eligible mobile base screen is ready, even
  while its territory data is still loading. Auth, data, code/Suspense, calendar,
  and territory-dependent detail/editor gates remain in place.
- A recipient first snapshot can complete its base before territory. If territory
  then fails, preserve the ready home/calendar/my-service shell. Territory consumers
  get the existing local error/retry UI instead of unmounting the whole app.
- Only a successfully published base belonging to the current store owner/session
  permits this fallback. No base, no local fallback. Nonrecipient first-load failures
  retain their existing behavior. A later background failure still preserves an
  already-complete snapshot and uses the existing notification.
- A territory retry uses the existing complete-snapshot path. Do not mark
  `loadedOnceRef` or `recipientTerritoryLoaded` merely because base is available.
  `retryBuildingRead` and `fullBuildingReader.retry` join one in-flight retry.
  Tools' request/requestMap remain no-ops during the initial recipient read.
- Existing stale-response guards, draining launched reads after failure, recipient
  scope checks, save/cancel semantics, and full-data editor gates are unchanged.

## Switch

`VITE_ROUTE_STARTUP_READY_ENABLED` uses
`(VITE_ROUTE_STARTUP_READY_ENABLED ?? VITE_DEMO_MODE) === 'true'`.
Production unset is off; demo unset is on; explicit false disables either.
Build with false and redeploy to restore the old startup/partial-failure behavior.
No DB changes, data migration, or persistent cache changes.

## What Remains Deliberately Unchanged

- First-load requests and their ordering. The initial full-store path still waits
  for all slices. Fixing the mobile admin/leader calendar's boot condition does
  **not** independently make their cold initial data request complete earlier.
- Base still includes several slices not displayed on home. Separating those is
  a later query-plan stage, not part of this change.
- Recipient/full store remounts for some map links, calendar expiry recovery,
  focus timers, notification cache lifetime, and unassigned-card lookup remain
  separate follow-ups. No new cache freshness promises are introduced here.
- Retry remains a conservative complete read, not a territory-only optimization.

## Automated Verification

- Before implementation, the new route startup/partial-failure tests failed in
  seven cases. After implementation: workspace 3,237 tests / 309 files pass.
- Exact demo integration: 3,259 tests / 310 files pass. Demo includes unrelated
  pre-existing changes, so its count differs. TypeScript/build and workspace lint pass.
- Startup tests: recipient home/calendar/my-service; mobile admin/leader calendar;
  territory consumer remains blocked; local failure/retry preserves shell mounting.
- Store tests: sequential and parallel initial reads, failed cards/buildings/history,
  failed base stays global, repeated failed retry, joined retries, full completeness,
  logout during retry and stale callback cannot start another read.
- Switch matrix: production/demo default, explicit true, explicit false.

Mutation checks in isolated disposable copies:

| Deliberately removed | Failing tests |
| --- | ---: |
| Route-based boot dismissal | 5 |
| Partial failure isolation | 5 |
| Complete-snapshot retry | 2 |
| Joining simultaneous retries | 2 |

## Actual Demo DB / Browser Verification

`scripts/verifyRouteStartupDemo.mjs` uses a real demo volunteer account, Chromium
390x844, and actual demo reads. It rejects production DB hosts and business writes;
only authentication bookkeeping is allowed. Automatic session closure is intercepted.
External services are blocked. No user records are created, saved, or cancelled.

Paired old demo build vs candidate, +150ms per request and +5s on buildings:

| Observation | Old demo | Candidate |
| --- | ---: | ---: |
| Home DOM first mounted | 1.05s | 1.32s |
| Home top at that moment (844px viewport) | 917px, below viewport | 73px, visible |
| Boot DOM removed / home visible | 7.30s | 1.32s |
| Reload requests | 34 | 34 |
| Decoded response bodies | 60,782 bytes | 60,781 bytes |

These are injected-delay samples, not production speed estimates or gzip savings.
The one-byte response difference is not a saving claim. The fix removes the extra
boot wait; it does not eliminate these requests.

Failure sequence also verified on the candidate:

1. Reload with buildings returning 503: home remains visible, navigation remains.
2. My Service -> restaurant tool: incomplete data is blocked with a retry button.
3. Retry while still failing: error remains local; no empty completed tool appears.
4. Restore connection, delay buildings: tool stays in loading state.
5. Complete retry: actual restaurant tool opens. No uncaught browser errors or
   unexpected business writes were observed.

Three-role navigation regression (150ms added per request): two laps through all
available home/calendar/my-service/zone tabs. Second lap: volunteer home/calendar/
my-service 0 requests each; leader calendar/my-service 0; admin calendar 0.
Leader/admin zone and return-home each still make one `get_my_notification_feed`
request. This pre-existing notification remount cost is left for the later stage.
No unexpected writes or uncaught browser errors in the navigation run.

Evidence (ignored local records): `backups/route-startup-20261130/` holds old/new
network results, screenshots, mutation reports, and exact candidate source path.
PIN is supplied at runtime and is not stored in the script or evidence.

## Integration / Review

The candidate is the exact previously deployed demo source plus only this change,
not this entire branch. Existing demo-only features remain intact. The separate
production deployment is not changed.

- Demo: `https://chinese-territory-app-demo.vercel.app`
- Deployment: `dpl_4vJxo9XpkBaAcbWqGUySRsX2qHWK`
- Artifact SHA-256: `97326033dc562c334bb78b7a8df29942ea705ec81cbf96ee7257a23d7c72756e`
- Public index, service worker, and 21 JavaScript files match the tested artifact.
- Production remains `dpl_Evczn9SgUZU9Jr8pLChgfaFieDje`.
- Repeated the full slow/failing/retry sequence on the public demo deployment:
  boot removed with home at 73px before buildings completed; local failure,
  failed retry, and successful tool opening all passed. No unexpected writes
  or uncaught browser errors. Live evidence is in `live-ui/result.json`.

Review focus: same ready condition in both boot gates, base ownership and failure
classification, complete retry/coalescing, detail gating, and nonrecipient cold-load
limitation. Review/approval must precede any production rollout or next-stage rewrite.
