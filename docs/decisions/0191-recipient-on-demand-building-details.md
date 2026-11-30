# Recipient building details only when consumed

- Date: 2026-11-30
- Status: demo deployed and public checks passed; production unchanged
- Follows: 0190 navigation wait audit, 0189 startup/map retention
- No database schema or permission changes.

## Contract

For the recipient workflow (including the demo administrator's volunteer preview),
plain home, calendar, My Service and personal settings do not request building/unit
details, boundaries or visit histories. Card metadata, summaries, assignments and
other existing home resources still load. This is not a claim of zero home requests.

An unambiguous assignment-map URL narrows details to that person's cards in that
event. A card-map URL intersects the requested card with server-discovered scope.
The URL never grants access. Shared event participants and other teams' assignments
are retained in calendar data; only the place detail read is narrowed.

Metadata scope and loaded detail scope are separate. The home screen does not set
a territory recovery checkpoint using an empty building list. Saves, cancellations,
realtime updates and foreground refreshes invalidate detail proof while on a list
screen, without eagerly downloading those details. A map entry verifies scope and
recovers changes before using cached details; failure or changed scope falls back
to the existing scoped snapshot. Existing history coverage, 30-minute safety bound,
queued writes and stale-response rejection remain in force.

The current detail scope is retained, not an unlimited cache of every map. Returning
to the same scope can reuse it. Different scopes can require another read. Unknown,
mixed or special map targets conservatively retain the existing full *recipient*
scope. Inspecting/editing tools explicitly request this scope and stay behind a
detail gate; opening a tool must not unmount its parent list. Other roles' normal
workflows are unchanged.

PC My Service and shared restaurant assignments use the existing small place-label
reader for names, addresses and directions. Missing details do not turn restaurant
rows or other teams into empty lists. Pending/failed label reads remain visible and
retryable. No placeholder details are passed to save handlers.

## Navigation waits

The accompanying 0190 fix lets a scoped calendar display read run ahead of queued
territory work. Publication and reuse require matching owner, generation, request
ticket, calendar scope, cache epoch and read version. Writes retain the authoritative
serialized path. Obsolete queued navigation is skipped; failed/current detail reads
cannot mark an editor ready. Personal settings no longer wait for territory/calendar.

## Flags

- `VITE_RECIPIENT_BUILDING_DEMAND_ENABLED=true` is explicit opt-in, including demo.
  It also requires recipient mode, recipient card scope and scoped visit histories.
- `VITE_RECIPIENT_NAVIGATION_READY_ENABLED` follows the demo fallback convention,
  and depends on route startup readiness. Explicit false disables it.
- Demo candidate enables both, preserving the existing demo's role-preview behavior.
  The exact current demo source was used; this branch was not deployed wholesale.
- Disable building demand to restore eager personal details. Disable navigation
  readiness to restore the prior display wait. Rebuild/redeploy is required.

## Verification

- Workspace: 3,331 tests / 314 files; build, lint and diff whitespace check pass.
- Exact integrated demo source: 494 focused tests / 7 files and build pass.
- Disposable mutations: all 12 caught, including eager home details, loading every
  related card for an assignment map, trusting an unverified map cache, exposing
  detail placeholders, PC restaurant labels, stale calendar proof, obsolete queue
  tickets and settings waiting for territory.
- Actual demo DB + actual React store: temporary building/unit on the test user's
  assigned card; save then cancel with 1,400ms extra detail-response delay. Store and
  a separate DB connection agree; real realtime signal arrives; cancellation remains
  absent after home/map return. Shared teams/cards/restaurants are semantically
  unchanged. Temporary fixtures were removed, including a failed harness run's fixture.
- Those writes used a React/JSDOM harness, not two physical phones or browser save
  buttons. Browser navigation below is read-only. No production data was changed.

### Browser measurements

Real demo API, Chromium mobile 390x844 and PC 1440x844. Administrator switched to
volunteer view. Requests delayed 150ms; building reads additionally delayed 5s.
Same candidate with only building-demand flag off/on; navigation-wait fix on in both.
Sequence: home -> calendar -> My Service -> settings -> home -> calendar.

| Metric | Mobile off -> on | PC off -> on |
| --- | --- | --- |
| Total sequence requests | 57 -> 56 | 54 -> 45 |
| Building/unit/history/boundary requests | 6 -> 0 | 6 -> 0 |
| Initial home visible | 1.88s -> 2.38s | 7.90s -> 2.38s |
| Calendar after click | 0.83s -> 0.32s | 0.33s -> 0.34s |
| My Service after click | 0.32s -> 0.81s | 0.33s -> 0.31s |

Single-run timings are not a universal speedup claim. Mobile first home/My Service
did not improve in this sample; the strong result is no premature place-detail reads.
Other requests and their timing differ with navigation and background notifications.

Actual volunteer: assignment map -> home -> same map, with candidate assets served
under the demo origin. Initial map has 1 card / 16 units and 2 detailed GETs (buildings,
units); repeat map has 0 detailed GETs. Map tiles/pins and counts render. Repeat map
still takes about 4.1s including verification/settling, with 29 requests; it is **not**
instant or request-free. Localhost map SDK produced a null/Event error and blank base
map; rerun under the registered demo origin renders normally without page errors.

## Evidence and next review

Ignored local evidence: `backups/navigation-ready-20261130/` (full network logs can
contain personal data). Final on/off UI reports, real DB checks, mutation results,
integrated source/archive and artifact hash are kept there. Public deployment identity
and byte verification are recorded after publishing.

Remaining efficiency work: map scope discovery can repeat assignment reads before
the detail read; map return still waits for verification. Do not remove those checks
without preserving revocations, shared assignments and save/cancel correctness.
Production remains on its existing deployment until separate review/authorization.

## Public demo verification

- Code commit: `af402dc`.
- Demo deployment: `dpl_8dno5gRR87yhJHR13nTvvvw1JuNC`.
- Artifact SHA-256: `b1d93e831139277753a47da8811c7eb5ab6790c011ecd7d4f9f44bd9864c6875`.
- Public index, service worker and all JavaScript assets: 23 files byte-matched to
  the verified artifact. Both new flags are enabled in that artifact.
- Production deployment remained `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`.
- Public mobile/PC volunteer-preview sequence again issued zero building, unit,
  boundary or visit-history requests. Calendar/My Service clicks measured roughly
  0.3s mobile and 0.8s PC in this run. Total requests were 46/55; timings/background
  request counts vary, so the local off/on table is not a guaranteed reduction.
- Public actual-volunteer map showed 1 card / 16 units, background tiles and pins.
  First map: 2 detail GETs; repeat: 0. Scope/other checks still made 30/29 total
  requests and repeat verification took about 4.1s including settling. No page errors
  or attempted blocked business writes in either public browser check.
- Public checks were read-only; slow save/cancel used the pre-deployment integrated
  candidate against the same demo DB as described above. Test fixtures are removed.
