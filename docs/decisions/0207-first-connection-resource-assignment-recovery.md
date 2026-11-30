# First-connection restaurant and informal assignment recovery

- Date: 2026-11-30
- Status: demo deployed and verified. Subsequent user-authorized production
  rollout is recorded separately in 0208; the evidence below describes the demo.
- Follows the withheld review in 0206. Production is not authorized by this work.
- No migration, permission, write-path, layout, or new feature flag changes.

## Repair

The `realtime:calendar-ready` store entry point now expands a calendar-only
request to include `eventAssignments`. This is owned by the store rather than
depending on each App caller remembering the extra slice. The new slice reads
`event_informal_assignments` and `event_restaurant_assignments`, not informal
assets/groups or building bodies. Existing calendar/card/scope reconciliation
is retained, including other teams.

A pending full resources snapshot is allowed to settle before the fresh
assignment read starts. Neither an in-flight recovery-map promise nor a
pre-subscription response can substitute for that read. Waiting and the new
query each have the existing 45-second load deadline. Timing out does not
schedule a later assignment query or publish its late response.

Full resources and narrow assignments share their publication generation.
The first-connection flag enables this resource guard even when the independent
shared-read flag is off. A newer full resource read invalidates an older narrow
response; logout invalidates the owner. Both assignment queries must succeed
before either array is published. Failure preserves prior data and rejects the
refresh, rather than declaring an empty list successful. There is no unbounded
retry loop. This retains the existing limitation that a failed catch-up needs
manual/foreground recovery; it is not an offline guarantee.

Settings deferral is checked before scheduling and again after waiting for
resources. Logging out while waiting starts no additional reads. The original
PostgreSQL-ready signal, duplicate suppression, calendar-read wait, and hook
cleanup protections remain in place.

## Automated verification

- Workspace: 3,501 tests / 321 files; full lint and TypeScript/Vite build pass.
- Exact public-demo source plus this patch: 3,513 tests / 322 files and build
  pass. Existing demo-only role-preview/group features and fixed footer are
  retained; the checkout was not substituted for the public source.
- 22 new store cases cover both tables, volunteer/admin, replacement/removal,
  slow pre-connection resource snapshots, unrelated-resource request counts,
  failed reads preserving both arrays, newer full-resource cancellation,
  settings and logout. Existing eight hook-to-store connection cases now also
  assert both assignment arrays, including B-team preservation.

Isolated mutations (restored between runs):

| Broken protection | Failed tests |
| --- | ---: |
| Omit the extra assignment catch-up | 8 |
| Remove pending-resource wait | 4 |
| Publish superseded assignment response | 2 |
| Publish despite one assignment query failing | 2 |
| Ignore settings after resource wait | 1 |
| Skip first ready recovery | 4 |
| Treat WebSocket join as PostgreSQL readiness | 3 |
| Reuse pre-connection calendar read | 4 |
| Remove initial calendar wait | 2 |
| Keep disposed hook's timer | 1 |

## Actual demo DB and realtime

Eight cases pass: Calendar/My Service x replacement/cancellation x normal/
1,200ms delayed HTTP. A disposable event has two participants with separate
restaurant and personal informal assignments. Another authenticated client
changes A or cancels A before the observer actually subscribes. On actual
PostgreSQL readiness, the candidate hook/store repairs both arrays without
delivering a fabricated row callback. B's participation and both target IDs
are preserved in the store and separately checked in the DB. Exactly one
readiness recovery runs per case. The fixture event is deleted and absence
verified. No production DB is used.

Slow My Service additionally holds the old restaurant response until after
readiness; Calendar holds its initial calendar response. These are two real
authenticated clients with a hook harness, not two physical phones. React act
warnings and multiple-client storage warnings occur in this harness; they are
not presented as an entirely warning-free browser run.

The first fixture used team-informal JSON, which correctly populated the UI
but did not create personal informal table rows. Its table assertion failed;
the fixture was removed. The final run deliberately uses the separate personal
assignment RPC so the omitted table is genuinely exercised. Team/card coverage
from 0205 and the expanded integration tests remains separate evidence.

## Cost, release and rollback

This closes a correctness gap, not a bandwidth optimization. Readiness adds
two assignment requests compared with 0205, not a full resources reload. The
live fixture includes recipient scope discovery, so its total is larger than
two: Calendar has 16-17 total calls and My Service 30-32. Do not compare these
different restaurant fixtures directly with 0205's card-only totals.

`VITE_CALENDAR_INITIAL_RECOVERY_ENABLED` is still the single opt-in. Its false
value restores legacy first-connect behavior and reopens the known gap. Keep
`VITE_MOBILE_TAB_LAYOUT_ENABLED=false`; no footer changes are included.

Evidence: `backups/calendar-assignments-20261130/` (private, not committed).
Production remains `dpl_2bjBJedjN6ee4kawo5r7wgCq9Jyn`.
Separate review and authorization are required before production rollout.

## Published demo and browser checks

- Code: `f783bd8`.
- Deployment: `dpl_7j9byvacUb41HYRXzsVtYHPqr6m6`.
- Build: `20261130125418`.
- Artifact: `b8e23b8c22e6175bb769f68fd3525373a96377abb576b3ed7fd5f3f274501617`.
- All 31 public HTML/worker/manifest/JS/CSS files match the verified artifact.
- Production deployment ID is unchanged; no remote flags changed in this work.
- Compiled-candidate WebKit at 390x844 covers actual volunteer login plus
  administrator/leader views and two tab circuits. Public-demo WebKit repeats
  leader-view cold My Service/Zone and Home/Calendar/My Service/Zone/Settings.
  API responses succeed, no page errors or prohibited business writes occur,
  and fixed-footer top/bottom checks pass. Screenshots were inspected. This
  does not claim a physical iPhone test or a separate leader-account login.

| Settled cold entry | 0205 | This repair |
| --- | ---: | ---: |
| Volunteer My Service | 34 | 36 |
| Leader-view My Service | 23 | 25 |
| Leader-view Zone | 29 | 31 |

Volunteer Calendar/My Service on the second circuit each issue zero requests.
No building/history requests occur on those volunteer lightweight screens.
The first all-role browser run overlapped intentional live fixture writes, so
its volunteer request totals are not used as a no-change baseline. A separate
post-cleanup volunteer run (`audit-after-user/result.json`) supplies the table.
The two-second catch-up debounce is included by waiting for PostgreSQL readiness
and at least 3.5 seconds of network quiet before changing phases.

Review these commits together with 0205/0206; this verification record is from
the implementing agent, not a claim of independent external approval.
