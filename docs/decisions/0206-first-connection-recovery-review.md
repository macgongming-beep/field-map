# First-connection recovery review

- Date: 2026-11-30
- Reviewed: `f35a152` and verification `4ed40cb` / 0205.
- Status: production approval withheld; one assignment correctness finding.
- Method: separate adversarial review pass by the coding agent, not an external
  reviewer. No application changes, live DB writes or deployment in this pass.

## P2: readiness recovery omits restaurant and informal assignments

App.tsx:304 always passes only `['calendar']`, including for
`realtime:calendar-ready`. Calendar reads update participant/card assignments,
but the restaurant/informal assignment arrays are published only by
useStore.ts's `resources` slice (lines 862-883). Recipient scope discovery can
update allowed card IDs but does not replace those displayed arrays. The
lightweight recipient branch adds cards, not resources.

Reproduction with unmodified implementation in an isolated copy:

1. My Service initializes with A assigned target 10 and B assigned target 20.
2. Server fixture state changes A to target 30, or removes A's assignment,
   before first connection readiness. No row notification is delivered.
3. Execute the same connection-ready store call used by App.
4. Calendar/participants update, but the resource array still has A -> 10.
   Both assignment classes reproduce this for volunteer and administrator.

Eight new assertions fail: two roles x two assignment classes x replacement/
removal. Actual results retain `[A,10],[B,20]` instead of `[A,30],[B,20]` or
`[B,20]`. This is stale state, not DB corruption. In particular replacement
leaves A participating, so My Service's per-user assignment list continues to
consume the old target (MobileTerritory.tsx:779-792, DesktopMyService.tsx:252-257).

This completes a pre-existing recovery gap rather than proving the new change
made all ordinary realtime paths worse. Nevertheless, the new first-connect
repair cannot be approved as covering assignment changes/cancellation while
these assignment classes remain omitted. 0205's eight real-DB cases cover card
assignments only; they do not establish restaurant/informal recovery.

## Verification in this pass

- Existing focused suite: 174 tests pass across useCalendarRealtime,
  useStore.calendarScope and useStore.settingsDemand.
- Isolated reproductions: all eight fail at the assignment equality assertion.
  The implementation files match the reviewed workspace byte-for-byte.
- No full suite, real DB fixture or physical phone rerun in this review.
- The gate, readiness-vs-join distinction, duplicate readiness suppression,
  pending calendar-read wait and lifecycle cleanup have no additional confirmed
  findings in this pass. A passing targeted suite is not proof of every race.

Private reproduction: `backups/calendar-first-review-20261130/`.

## Required follow-up

- Reconcile the separate assignment arrays on connection readiness as well as
  the calendar. Avoid downloading unrelated assets/groups solely because the
  existing resources slice bundles them together, where safely separable.
- Do not satisfy recovery from an in-flight resource response that began before
  readiness. Cover delayed pre-change replies, replacement, removal, other-team
  preservation, settings deferral and logout for these arrays.
- Add hook/App-to-store integration coverage, not just a pure helper test.
- Repeat actual demo multi-client cases with restaurant and informal targets,
  and remeasure first-connect requests. The existing +10 volunteer/+3 leader
  request cost is documented, not a new review finding; the corrected scope
  may change that cost.

Keep production unchanged until the follow-up is verified and reviewed.

Follow-up: 0207 implements the narrow assignment repair and adds regression,
mutation and actual demo DB/realtime evidence. This does not retroactively
change the above review result or authorize production deployment.
