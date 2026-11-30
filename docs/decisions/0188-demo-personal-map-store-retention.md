# 0188: Personal Map Round Trips Retain the Recipient Store

Date: 2026-11-30 (Asia/Seoul)
Status: demo deployed and verified; review follow-up and production transition in 0189.

## Why This Boundary

After 0187, a volunteer's ordinary card/informal map still changed the AppSession
key from recipient to full. Returning changed it back. Both legs discarded the
store, its loaded data and calendar cache. This is separate from a legitimate
assignment/scope check. Do not remove the read-mode key globally: unsupported
screens still need the full store.

## Contract

- Only actual recipient-mode users qualify. Administrators, leaders, developers,
  general maps, and unsupported/mixed targets keep their previous mode.
- Accept exactly `/map?cardId=<positive safe integer>` or
  `/map?informalId=<positive safe integer>`. Duplicate keys, extra targets,
  building/address/group/child targets and malformed IDs do not qualify.
- URL IDs never extend the reader's scope. It is still derived from server-side
  assignments, sessions, return visits and restaurant assignments.
- Include both primary and assigned cards of recent sessions, including ended
  sessions. The maps already display these for seven days; discovery previously
  included only active primary cards. Use the existing eight-day date margin,
  retain older active sessions, and fall back to started_at for null service_date.
- Ending a session is NOT revoking its recent-history card grant. A cancelled team
  card may remain visible if another independent grant still authorizes it. Do not
  alter that existing display policy in the name of optimization.
- Each warm map entry verifies calendar/assignments, current sessions and resources.
  Card maps also use restaurant assignments and informal search, so resources must
  not be omitted just because the URL has cardId rather than informalId.
- Reuse the existing recipient delta recovery after a successful unchanged-scope
  check. Changed/failed scope or delta recovery falls back to a fresh PERSONAL
  snapshot, never a global snapshot. Existing history completeness, overlap checks,
  30-minute safety net and stale-response guards remain unchanged.
- Until verification succeeds, RouteReadGate blocks the map while preserving the
  surrounding session. Failures expose retry; they are not treated as deletion.
  Resource failures must fail verification even if the older general failure flag
  is off. The entry has the existing 45-second deadline; HTTP cancellation is not
  introduced here. A retry may still queue behind an unfinished request.
- If initial territory loading failed before entering the map, its existing
  building retry gate has priority. The map gate must not hide that recovery
  action behind an endless wait for an initial snapshot.
- Going back to the same browser-history key is a new entry and checks again.
  A calendar scope/date change at the same URL also checks again. A cold map uses
  its complete initial snapshot once, but only if it belongs to that same entry.
- Leaving/logging out cannot publish a late entry's readiness. Queued map reads
  cannot start after the owning store is disposed.
- A revoked focused card remains an empty focused target, not a fallback to all
  remaining personal cards. Other cards and teams are not removed from the store.

## Switch and Integration

`VITE_PERSONAL_MAP_RETENTION_ENABLED` follows `(flag ?? VITE_DEMO_MODE) === 'true'`.
Production unset is off; explicit false disables demo too. Recipient mode must
already be enabled. Realtime enables delta recovery; without it a fresh scoped
snapshot remains the fallback. Calendar windowing may be on or off.

No database migration, permission change, persisted cache, or business mutation.
Rollback: build with the new flag false and redeploy. Legacy map remount behavior
and active-primary-only discovery return; no stored data needs restoration.

Integrate only this diff into the exact currently deployed demo, preserving its
independent role-preview and other features. Do not deploy this branch wholesale.
Production is not changed by this work.

## Verification

Automated coverage includes switch/role matrix, strict route parsing, recent ended
and assigned session cards, current-owner scope changes, failure/retry, cold entry,
same-history-key re-entry, calendar-scope changes, logout while queued, other-team
assignment preservation and expired focused targets. Existing mutation and slow
save/cancel tests remain part of the full suite; mutation implementation is unchanged.

Mutation checks remove each of: route retention, recent-session coverage, the entry
gate, queued logout protection, and revoked-focus protection. All five are caught.

Workspace full suite: 3,278 tests / 311 files passed. Exact integrated demo full
suite: 3,300 tests / 312 files passed. After the final building-retry priority
adjustment, App routing tests were rerun: workspace 59, integrated demo 58 passed.
The integrated demo preserves its independent role-preview behavior and tests.
Workspace lint and both builds passed, separately from browser measurements.

`scripts/verifyPersonalMapDemo.mjs` uses the real demo database and volunteer login.
It blocks business writes and production hosts; auth bookkeeping is allowed and
automatic session closure is intercepted. PIN is provided only at runtime.
Because this account has historical assignments rather than today's service, the
browser Date is fixed at 2026-10-23 12:00 KST. Timers run normally. DB dates are not
edited. Router history entries exercise the same link routes without creating a
new assignment. This is not a real two-device write/cancel smoke test.

Chromium 390x844, +150ms per API read; the second lap also adds 3 seconds to each
calendar response. Local candidate bytes are served inside the isolated browser
under the registered demo origin for Naver. Telemetry is disabled in the harness.
Requests below are Supabase REST/RPC, excluding auth, static media and WebSockets.
Bytes are decoded response bodies, NOT billed egress or gzip savings.

| Warm round trip | Before | After |
| --- | ---: | ---: |
| Personal card map, enter + return | 23 + 32 = 55 | 24 + 1 = 25 |
| Informal map, enter + return | 21 + 32 = 53 | 22 + 1 = 23 |

The extra entry request is not hidden: scope validation remains conservative.
The eliminated cost is store reconstruction and the return-leg full reload.
The remaining return request is `get_my_notification_feed` from header remounting,
not a territory read. Candidate warm entries read building IDs/change signals,
not unscoped building details; unchanged-history body reads are absent.

The slow map stays gated until verification finishes. Injected calendar failure
shows retry without opening stale map data; restoring the connection opens it.
Cold reload must have one card-scope discovery and one resource snapshot, not an
extra post-startup repeat. Evidence is in ignored `backups/personal-map-20261130/`.

Earlier local-origin trials exposed Naver origin authentication failure. Another
trial served Vite's HTML fallback as the hosting-only analytics script. These are
excluded from accepted evidence; the registered-origin harness explicitly suppresses
hosting telemetry. Do not describe those early trials as passing application QA.

## Demo Deployment

- URL: https://chinese-territory-app-demo.vercel.app
- Deployment: `dpl_55T2Tf4MgzDjTbrNYdmeb6n7EMBr`
- Artifact SHA-256: `264aaddcb17029d9453aa0f2cc0acefdfd8c7690eed81d07756acea93ebdd3cd`
- Exact previous demo source plus this patch, with the new flag explicitly true;
  deployment uses the 0138 single verified-artifact path.
- Public index, service worker and JavaScript assets: all 23 checked files match
  the verified local build byte-for-byte.
- Public demo browser rerun passed both ordinary/slow laps with the same table
  above, failure/retry and cold-entry checks; no unexpected failed requests,
  page errors or blocked business writes. Recorded in `live/result.json`.
- Production remains `dpl_Evczn9SgUZU9Jr8pLChgfaFieDje` (unchanged).

The browser test blocks service workers for an isolated deployment check; it does
not replace a separate installed-PWA update test. Existing demo installations
should use their normal update prompt before manual verification.

## Remaining Work

- A warm entry is still a server check and can show a local wait; this is not an
  instant/zero-request map promise. Reducing that check needs a separate freshness
  contract for direct card assignments and informal resources.
- Header notification remount costs one request on return.
- Unknown/combined map URLs still switch to full mode deliberately.
- Home-to-map calendar scope changes may read again on returning home. The paired
  measurement above starts from My Service, whose scope matches the map.
- No fresh DB save/cancel was performed by this read-only browser script. Automated
  tests verify assignment changes, another team, ended sessions and stale writes.
- Independent review corrections and the separately approved production transition
  are recorded below and in [0189](0189-production-route-startup-personal-map.md).

## Independent Review Follow-up

The separate-context review found two P2 issues before production:

1. DesktopMap ignored a missing focused card and showed the remaining personal
   cards. DesktopApp retaining the ID alone was insufficient. The correction
   projects an empty desktop map scope for a revoked strict recipient card target,
   covering pins, aggregates, boundaries, card lists and realtime subscriptions.
   The owning store still retains the other authorized cards. Other roles and
   unsupported routes keep their prior behavior.
2. With recent-session scoping and the general failure guard both off, the initial
   visits read swallowed a session-detail failure. The new cold-map proof could
   then count it as complete. Retained recipient mode now requires a successful
   session read independently of those flags, as it already does for resources.
   Both failing startup configurations are covered along with successful retry.

Production already has the two protective settings enabled, but the conditional
bug is corrected rather than relying on that deployment detail. The user approved
both stages for production after review; final verification is recorded in 0189.

The corrected demo was deployed as `dpl_CJH9sx7ooEfaGXgdu8UrhYNviDJ2`, artifact
`8ba4558c59c391a2e924e060e7fbf8e2290739be72068ca55026a3ae37e5c28d`. Its 23 public
execution files matched. Repeated real-demo browser checks passed with the same
25/23 round-trip counts, slow responses, failure/retry and cold entry. The separate
final reviewer reported no remaining blockers; see 0189 for counts and limits.
