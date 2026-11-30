# Calendar and My Service: first-entry read plans

- Date: 2026-11-30
- Scope: deployed on demo, no schema or production change.
- Flag: `VITE_ENTRY_READ_DEMAND_ENABLED=true`, explicit opt-in even on demo.
- Prerequisites: `VITE_SHARED_READ_FRESHNESS_ENABLED` and
  `VITE_SHARED_READ_FAILURE_GUARD_ENABLED`. Missing guards disable this feature.

## Decision and contracts

The mobile month view needs calendar/assignment relations, special periods and
configuration, not initial building bodies, personal territory discovery,
resources, service sessions or return visits. It reads only those three slices.
Assignment relations are not filtered down to the current participant.

Scoped My Service needs calendar, cards, resources, own sessions, return visits
and configuration. Independent resources/session/return/config reads start with
calendar/discovery, rather than waiting behind them. It omits building bodies,
visit history, boundaries, special periods and restaurant requests. This applies
to the volunteer scoped view on mobile/desktop and the mobile leader landing
view. Desktop calendar immediately displays assignment detail and deliberately
keeps its existing initialization; other full desktop views also remain unchanged.

- Exact plain routes only; event links and other query routes retain full startup.
- A partial screen is not a complete store snapshot or recovery checkpoint.
- Detail/assignment/service tools request the existing complete read and remain
  behind TerritoryReadGate/FullBuildingGate until it succeeds. The parent month
  screen stays mounted during this work and its retryable error state.
- A transition to another route cannot use partial readiness as full readiness.
  A late calendar success/error cannot replace a newer service-ready state.
- All independently started reads settle before failure/retry completion. Logout
  ownership checks discard old replies and prevent follow-up bootstrap reads.
- Mutation/realtime/reconciliation paths, cache lifetimes, cancellation checks
  and full shared assignment relations are unchanged. Partial startup does not
  run the unassigned-card bootstrap. Month-only startup skips stale-session
  closure; service/full startup keeps its existing behavior.
- Once tools require complete data, that store keeps the complete mode. This is
  conservative demand separation, not a new per-resource cache architecture.

## Measurements

Actual demo API, authenticated admin switching view modes, Chromium 390px, cold
JS memory with login retained, 150ms added to API responses. Before uses the
previous public demo; after uses this candidate's local assets with the same DB.
Counts include authentication and page-owned reads.

| Cold entry | Before | After |
| --- | ---: | ---: |
| Volunteer mobile calendar | 29 | 9 |
| Leader/admin mobile calendar | 24 | 9 |
| Volunteer My Service | 31 | 27 |
| Leader mobile My Service | 25 | 20 |

The second unchanged calendar/service loop still makes zero additional requests.
Home/zone counts are unchanged. The nine month requests comprise auth/user reads,
calendar, periods, two configuration reads and notification feed. Timing samples
are not a controlled public-to-public speed claim: local asset delivery differs.
My Service still performs scoped discovery and summaries; some duplicate scope
checks remain. Do not claim it has no waits or that cancellation became cheaper.

## Safety verification

- Full workspace suite: 3,426 tests / 318 files pass; build and lint pass.
- Exact integrated demo source: 451 focused tests across five files pass,
  including recipient, failed reads, shared freshness and entry-demand tests.
- Store tests: all mobile-calendar roles, explicit off/prerequisite flags,
  concurrent required service reads, resource/session failures and retry,
  partial-to-full transition, cancellation during promotion, logout, late route
  completion/failure. App tests verify both detail and service-tool gates.
- Deliberate mutations are caught: late route readiness (1 failing test), eager
  month reads (4), premature detail (1), premature service tool (1), serial
  service reads (1), removed owner guard (2). Failures are behavioral assertions,
  not compilation/setup failures.
- Actual demo DB and realtime, two separately authenticated clients: disposable
  two-team event with existing cards. Cancel A while calendar detail promotion
  waits; A's participant/card disappear and B's participant/card remain. Repeat
  from My Service, then re-add A and check B again. Four scenarios cover normal
  responses and 1200ms delay per response. Fixture event removal is verified.
  Existing card ownership outside that event is not changed.
- That live DB harness runs actual hooks in JSDOM, not two physical phones.
  Calendar cancellation overlapping promotion still makes 50 reads in the
  scenario; service cancellation makes 13. Those conservative recovery paths
  are retained, not counted as this change's savings.

## Release and rollback

Preserve the current demo's role-preview, zone, bottom-navigation and building
demand changes when integrating; this workspace is not its complete baseline.
Production remains untouched. Code commit: `f8ac882`. Demo deployment:
`dpl_D5swDgkpG361spcXwmj27CfqPWMV`; verified artifact:
`d423a15d575c20c19aac5be38e2565c63e2076c98675ad95bad8414d7f480bbd`.
All 30 public HTML/service-worker/JS/CSS files match byte-for-byte. Production
remains `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`.

Candidate WebKit UI checks at 390px and 1440px passed against the actual demo API.
The mobile month makes nine cold requests and does not read buildings, sessions,
resources or return visits. Holding the detail resource reply keeps actual
assignment detail hidden; releasing it opens the real detail screen. Both sizes'
volunteer My Service make 27 cold requests without buildings/history/periods or
restaurant requests. Page errors and unexpected writes: zero. Screenshots were
inspected. Tests block service workers and simulate WebKit, not a physical iPhone
PWA update. Desktop calendar retains full initialization (56 requests in this UI
scenario); opening mobile detail also adds its existing full/panel reads (64).
These are intentional deferrals, not a claim that every end-to-end workflow has
fewer requests. Automatic stale-session closure is stubbed in the read-only UI
harness, not disabled in the app's service/full plan.

The same WebKit checks passed on the published demo with identical counts at both
widths, no page errors and no prohibited writes. One preceding public run reported
WebKit access-control errors during desktop route changes. It did not reproduce
after requiring two seconds of request inactivity before harness navigation,
instead of 350ms. This suggests a navigation/interception timing issue but does
not prove its cause; retain the failed-run observation rather than treating it as
an app fix. Cold entry and delayed detail gating passed in the final public run.

Rollback: set `VITE_ENTRY_READ_DEMAND_ENABLED=false` and rebuild. Original eager
startup returns; settings-only demand and earlier cache optimizations remain
independent. No database rollback or record changes are required.

Private evidence and reproducible harnesses: `backups/entry-demand-20261130/`.

Next: review this bounded change before production. Separately measure remaining
service scope-check duplication and cancellation recovery; do not remove those
checks or extend cache TTLs just to reduce the request count.
