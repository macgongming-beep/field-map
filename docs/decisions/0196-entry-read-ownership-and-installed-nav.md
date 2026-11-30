# Entry-read ownership and installed-app bottom navigation

- Date: 2026-11-30
- Scope: demo only. No DB changes or production deployment.
- Follows the independent review of 0195 and the unresolved physical report in 0193.

Physical follow-up: the user confirmed updates work but the gap still remains.
The bounded-inset candidate did not fix their device. See
[0198](0198-demo-mobile-tab-scroll-layout.md) for the separate-scrolling candidate.

## Review fixes

1. Partial calendar entry bypasses the recipient queue. Its full-calendar response
   therefore must check the calendar version/scope whenever entry demand is enabled,
   even if both calendar-window and event-refresh flags are explicitly false.
   Otherwise an older complete response can restore a canceled participant/card.
   The entry feature's existing prerequisite guards remain required.
2. Each entry plan instance owns its startup completion and retries. Leaving that
   plan makes its old fetchAll obsolete before retry, error and loading updates.
   Compare instance identity, not just plan name: Calendar -> Service -> Calendar
   must not let the first Calendar declare the second one ready.

This does not remove assignment verification, mutation recovery or full-read
serialization. It does not cancel HTTP requests already sent. A current entry
can still retry a superseded read within the existing deadline; an abandoned
entry can no longer compete with it indefinitely. Detail/full-building gates,
other teams' assignments and snapshot completeness contracts remain unchanged.

## Bottom navigation follow-up

The user confirmed the installed iPhone app still has the oversized bottom area
after updating. The position-only change in 0193 did NOT resolve their report.
Do not attribute this to a missed update or claim the physical defect is fixed.

The old CSS retained an unrestricted safe-area bottom inset. The new candidate
bounds that inset to 34 CSS screen pixels only in standalone mode, and divides
the inset by the root font zoom so large text does not magnify gesture spacing.
Normal browser mode keeps its reported inset. Existing viewport-top anchoring,
tablet centering and larger controls/text remain. No viewport polling is added.

34px is an explicit UI cap, not a measurement from the user's phone. WebKit
[301172](https://bugs.webkit.org/show_bug.cgi?id=301172) reports inflated standalone
safe-area insets, but that does not establish this phone's root cause. Physical
iPhone PWA confirmation remains required; future devices needing a larger gesture
area may require revisiting this cap. This change has no data-flow dependency.

## Verification

- Full workspace suite: 318 files / 3,432 tests pass; build and lint pass.
- Exact integrated demo source: 450 focused tests across four store files pass;
  its build passes. Preserve the current demo's extra role/Zone work.
- New store tests: old-calendar retry after Service navigation; cancellation
  with calendar flags off; feature-off baseline; guard-on baseline; Calendar ->
  Service -> Calendar while the final configuration read remains pending.
- Deliberate mutations: remove entry-demand calendar guard -> 1 failure; remove
  entry ownership check -> 2 failures; compare only plan names -> 1 failure.
  These are behavioral assertions, not setup/compilation failures.
- Actual demo DB + realtime, separately authenticated admin and volunteer clients:
  normal and 1200ms delayed responses, Calendar detail promotion and My Service.
  Cancel team A, retain team B's participant/card, re-add A, retain B again.
  All four scenarios pass; disposable event deletion verified. The harness runs
  actual hooks in JSDOM, not two physical phones. Existing cancellation recovery
  counts remain 50 (overlapping detail promotion) / 13 (service); not a savings claim.
- Actual demo API with before/after assets in Chromium, saved volunteer preview:
  cold Calendar request held, navigate to Service before release; each response
  delayed 600ms. One controlled sample: 167 -> 46 total requests, 61 -> 12 calendar
  requests. Old Calendar periods reads 9 -> 1, resource reads 8 -> 1. No further
  requests during four seconds after settling, no page errors or unexpected writes.
  Navigation during loading is programmatically dispatched. Counts are this
  overlap scenario, not typical navigation or physical-device timing estimates.
  Scoped discovery/current-route verification still account for remaining reads.
- Candidate WebKit UI: 390px/1440px, actual demo API. Mobile month 9 requests;
  detail hidden while restaurant-assignment reply is held, visible after release;
  My Service 27 requests, no building/history prefetch. Desktop calendar retains
  its full 56-request path. No page errors/unexpected business writes.
- Bottom-nav browser geometry: Chromium + WebKit, 408 cases plus 24 viewport
  resizes, widths 359/390/430/760, three font sizes, short/long pages and scrolling.
  Standalone media rule explicitly simulated; insets 0/21/34/100 injected. A 100px
  inset has the same menu height as 34px; removing the cap fails the browser test.
  These tests do not reproduce the physical iOS compositor/PWA environment.

Private reproducible harnesses, request traces and screenshots:
`backups/entry-fixes-20261130/` (ignored; no credentials in the committed record).

## Release and rollback

Only the integrated, verified demo artifact is eligible for deployment. Keep
production unchanged. The data fixes follow `VITE_ENTRY_READ_DEMAND_ENABLED`;
turning it off restores eager startup without changing DB records. The nav CSS
is independent; revert its focused inset/zoom change to undo this candidate.

Before production: review the new ownership tests and get physical confirmation
that the updated demo's Home/Calendar/Zone bottom navigation no longer enlarges.

## Published demo verification

- Code: `97c8331`.
- Demo deployment: `dpl_EcxYgX8p8zhbweuv7bBXTWHf9AhK`.
- Artifact: `f16cd2b27fab8d1c6045f1164577a0245bd09473c07df56231c6e8e767498d0b`.
- All 30 public HTML/worker/JS/CSS files byte-match the tested artifact.
- Production still `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`; no production changes.
- Public WebKit at 390px/1440px repeats the candidate cold-entry/detail checks
  with the same request counts; no page errors or unexpected writes.
- Public leader preview: Home, Calendar, My Service, Zone, Settings all have a
  61px footer ending at y=843.98 in an 844px viewport. Screenshots inspected.
  This ordinary WebKit browser has a zero native safe-area inset; it verifies
  route consistency, not the installed iPhone's gesture area. Separate injected
  inset tests above verify the standalone cap. Physical outcome is still unknown.

Re-review checklist: flags-off late cancellation, abandoned-entry retries,
same-plan re-entry ownership, detail gating and the standalone-only inset cap.
No additional blocking data issue found in the follow-up inspection; this is
the implementing agent's recheck, not a claim of another external review.
