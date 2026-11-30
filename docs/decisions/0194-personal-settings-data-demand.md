# Personal settings: defer unused business reads

- Date: 2026-11-30
- Scope: deployed and verified on demo; no schema or production changes.
- Flag: `VITE_SETTINGS_READ_DEMAND_ENABLED=true`, explicit opt-in, including demo.

## Diagnosis and boundary

0193 removed the recipient settings screen's loading barrier, not its requests.
`useStore.fetchAll` still initialized every slice and used the same broad plan on
foreground. Recipient calendar reads also discovered assignments/cards even when
no building detail was requested. A successful second navigation loop reused
calendar caches; cold initialization was a separate, larger cost.

This change addresses personal settings only. Home, calendar, service and zone
still use their existing read plans. Further route-specific work is not claimed
complete. In particular, zone last-visit sorting and visit-needed counts cannot
be replaced by empty buildings/history: they need an equivalent server summary.

## Contract

- Reuse the exact personal-settings allowlist (settings, profile, privacy,
  notification/location preferences). Event/chat links and management pages are
  not exempt. All roles are supported; authentication is never bypassed.
- On cold settings entry, the shared store reads only `system` configuration.
  Auth/profile, notification badge, maintenance notice and page-owned requests
  remain. Admin place-change attention counts also remain. No automatic session
  closure or unassigned-card bootstrap starts from settings alone.
- Keep business realtime subscriptions alive. While on settings, remember
  calendar/participant/place/unit changes and invalidate calendar display caches,
  instead of starting their data reads. Reconnect recovery follows the same rule.
- Settings foreground/manual refresh reads configuration and marks business data
  for reconciliation. Do not falsely advance territory/history checkpoints.
- On leaving settings, if data was never loaded or a change was deferred, run the
  existing complete read/reconciliation before exposing business pages. A second
  change during that work cannot be cleared by an older completion. Superseded
  recovery retries within the existing 45-second deadline; real failure does not
  declare the old snapshot fresh or leave an endless spinner.
- An unchanged warm round trip retains the existing snapshot/cache. Role/account
  store ownership and cache TTLs are unchanged.
- Explicit mutation refreshes are not skipped. Participant background refresh has
  a separate argument; save completion still uses the foreground/default path.
  Already-started business work is allowed to finish when navigating to settings;
  this is not cancellation of in-flight saves or a promise of zero packets at entry.
- An old calendar result cannot publish after its deferred read owner is disposed.
- A settings configuration reply finishing after a newer business-route read
  cannot overwrite that route's configuration or error state.

## Real demo request measurements

Chromium, 390px, same saved demo admin account with three view modes, auth retained
across reload but JS cache cleared. Each API request had 150ms additional delay.
Counts include authentication and page-owned reads, not just shared-store slices.

| Cold settings entry | Before | After |
| --- | ---: | ---: |
| Volunteer view | 29 | 7 |
| Leader view | 23 | 7 |
| Admin view | 24 | 8 |

Remaining seven: two `app_users`, verify-session, auto-login bookkeeping, two
`app_settings` (store/maintenance), notification feed. Admin adds its place-change
request count. No calendar, assignment, building, visit-history, service-session,
return-visit or informal-resource read occurred on cold settings.

An unchanged second loop retained 0 additional calendar/service requests; warm
settings still has its notification request (admin also has attention counts).
Cold home/calendar/service counts are unchanged. After a settings-only cold start,
the first business page still needs its initial data: the volunteer home transition
made 25 requests and took about 1.79s in this sample. Do not describe that as an
overall startup speedup for users who immediately leave settings.

WebKit, local candidate assets + actual demo API: settings visible at 892ms mobile,
1266ms desktop. Simulated focus after the two-minute cooldown made two requests,
with zero loading frames, both sizes (0193 measured 23 foreground requests).
These are browser tests, not a physical iPhone PWA measurement. Desktop has its
own profile/login-history reads, so its cold total differs from mobile.

## Safety evidence

- Hook tests cover all four roles, disabled/unset flag, exact routes, cold settings
  to business pages, unchanged warm reuse, dirty realtime deferral, failure/retry,
  logout, overlapping changes and mutation/recovery supersession.
- Team fixtures: change A's card then cancel A; B's card remains for volunteer,
  leader and admin. This is a store-level controlled-response test, not a new
  physical-device team assignment test.
- Actual demo DB, two separately logged-in clients, real realtime subscription:
  an observer stays on settings while the other client cancels/re-adds a fixture
  participant. Settings starts zero business reads. On return, cancellation/add
  is present and the other participant remains. Repeated with 1200ms response
  delay. Fixture event removed and removal verified. These are actual hooks via
  JSDOM, not two phones; the fixture does not contain shared team cards.
- Mutation tests: force eager settings reads (7 failures), forget dirty state (9),
  remove realtime deferral (6), allow post-logout publication (1), ignore
  superseded recovery (1), and allow late settings overwrite (2). Each causes
  assertion failures in the 25-case store suite, not a test startup error.
- Existing save/cancel, assignment and stale-response suites remain required.

Final workspace suite: 3,404 tests / 317 files passed with two workers. An earlier
run hit the existing group-service SQL setup test's five-second timeout; the final
run passed without relaxing that limit or changing its test. App build and lint
passed. The exact integrated demo source passed 546 focused tests across six files.

## Release and remaining work

The integrated demo candidate preserves its existing role-preview, zone, bottom
navigation and on-demand building changes. It is not a wholesale replacement with
this workspace's older baseline. Production stays unchanged.

Demo release (2026-11-30): code `c0e5015`, deployment
`dpl_CW9tEiakjt2pWWbpWjJS2NqPd22j`, artifact
`5c4b43957a7433cc44fc93a9fcac9001671e8ea409b06967ae9954e135a9226f`.
The public HTML, service worker and JS/CSS assets (30 files) match the verified
artifact byte-for-byte. Production remains `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`.

Public demo WebKit smoke, authenticated admin in volunteer view, 150ms added per
API request: mobile settings reopened in 1,411ms with seven requests; PC in
1,905ms with nine requests (its profile/login-history reads remain). Neither read
calendar, assignments, buildings or visit history. Simulated foreground after the
two-minute cooldown made two requests and no loading frames at either size.
No page errors or prohibited requests were recorded; both screenshots inspected.
Service workers were blocked in this harness: this verifies the published app,
not an installed iPhone's update transition. It is not a guarantee of those exact
timings on every network.

Rollback: set `VITE_SETTINGS_READ_DEMAND_ENABLED=false` and rebuild. This restores
eager shared initialization/realtime reads; no database rollback is needed. The
older settings-readiness flag can remain enabled independently.

Next priorities: route-specific home/calendar/service startup and foreground
plans; zone summary parity before deferring history; shared notification badge
ownership to avoid per-header remount reads. Do not extend cache lifetimes or
remove assignment/cancellation checks as a substitute.

Private traces, exact source archive, real-DB results and mutation logs:
`backups/settings-demand-20261130/` (ignored).
