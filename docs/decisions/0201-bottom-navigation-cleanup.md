# Remove obsolete navigation workarounds after device confirmation

- Date: 2026-11-30
- Scope: demo cleanup only; no DB, read/cache or production changes.
- Supersedes the speculative positioning/inset portions of 0193 and 0196,
  and retires the temporary diagnostic UI from 0199.

## Evidence and boundary

The user confirmed the 0200 demo fixes their installed iPhone layout. The actual
report showed vh=874 and dvh/svh=812, with a normal 34px safe-bottom inset.
The successful version also contains 0198's flow navigation/inner scroller.
That combination has physical evidence; returning to document scrolling does
not. Therefore retain the proven structure and standalone vh override rather
than changing the scroll architecture again during cleanup.

Remove the 34px cap, global top/dvh anchor, translation and its flow reset.
Flow navigation never needed those rules: they were overridden by its position
and inset. Keep native safe-area padding with font-zoom compensation. Non-flow
fallback uses the original fixed bottom edge. Tablet centering is retained.
Remove the temporary display-check component, collector, translations and their
component tests. Existing source history retains the diagnostic tool if needed.

The update banner, manual update check, running-build display and waiting-worker
fixes are separate fixes and stay. No service worker logic is edited here.

## Validation

Check source and compiled styles in Chromium/WebKit: flow menus, original fixed
fallback, multiple viewport sizes/font scales, scrolling and native safe insets
including values above 34px. Reproduce the reported 812/874 CSS-unit difference;
the installed shell/menu must still end at 874. Mutations restoring the cap or
short height must fail the geometry checks. Browser geometry is not a physical
iOS keyboard/compositor test.

Use the exact current public-demo source as integration base, not a wholesale
workspace replacement. Verify service-worker update from the previous demo,
route navigation and public artifact hashes. Keep production unchanged.

Results before publication:
- Full workspace: 321 files / 3,450 tests pass; lint passes. Integrated build
  and 31 focused layout/update tests pass. Existing chunk-size warning remains.
- Source and compiled CSS each pass 432 flow-layout cases, 24 compact/input
  checks and 48 measured-unit cases. Fixed fallback passes 408 cases plus 24
  resizes. Native inset restoration and short-height mutations both fail checks.
- WebKit with actual demo API: old worker -> waiting notice -> manual update
  succeeds; Settings manual check and running build remain visible. No page
  errors or failed requests. Business writes are blocked by the harness.
- Modeled phone geometry on Home/Calendar/My Service/Zone/Settings: nav y=785,
  height=89, bottom=874. Settings screenshot inspected. The previous version was
  physically confirmed by the user; this cleanup is browser-verified, not yet
  separately confirmed on the physical phone.
- Private evidence: `backups/nav-cleanup-20261130/`.

## Published demo

- Code: `1a33e4a`; running build `20261130102743`.
- Deployment: `dpl_nPMYMYqJtTyb6GksA3vxNf7vxDoP`.
- Artifact: `4912c701b050f8e3dd0dec7475769a512f6df1a6a26ee5ff688b0aeeef6514bc`.
- All 30 public HTML/worker/JS/CSS files byte-match the verified prebuilt output.
- Public WebKit repeats Settings/manual update and the five modeled-device
  routes with the same geometry. No page errors or failed business requests;
  one canceled Vercel analytics-script request is recorded separately.
- Production remains `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`, unchanged.

## Earlier read/cache work still awaiting release

- 0191: recipient building details on demand and navigation readiness.
- 0192: reuse this map entry's fresh assignment verification, not stale proof.
- 0194: settings-only reads and deferred business reconciliation.
- 0195/0196: calendar/service entry plans; cancellation freshness with flags off;
  abandoned-entry retry ownership including Calendar -> Service -> Calendar.
- 0197-0201: update visibility and installed-tab layout follow-ups.

These are demo changes, not completed production rollouts. Finish the remaining
re-review of 0196 and review the integrated release/flags before production.
Prior actual-DB save/cancel and two-team results are in 0191/0192/0195/0196;
this CSS cleanup does not claim to rerun those mutations against the DB.

Later candidates remain separate: Zone needs equivalent summaries before its
history/detail reads can be deferred; My Service still repeats some scope checks;
notification badges can share ownership instead of refetching per header mount.
Do not lengthen cache TTLs or remove cancellation/assignment verification to
hide these costs. Existing detail gates, write recovery and account isolation stay.
