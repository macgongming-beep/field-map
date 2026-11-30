# Bottom navigation placement and recipient settings reopening

- Date: 2026-11-30
- Scope: demo only; no database changes.
- Status: candidate verified in browsers; physical iPhone PWA confirmation pending.

## Reports and evidence

The user supplied iPhone installed-app screenshots: leader Zone has a large gap
below its bottom navigation, while Settings has normal spacing. The user says
scrolling or returning from Settings does not change the gap. Both routes render
the same `.bottom-nav`; there is no separate Zone navigation height.

The original gap did not reproduce in desktop Chromium or Playwright WebKit.
WebKit has reports of bottom-fixed placement and standalone safe-area problems:
[301172](https://bugs.webkit.org/show_bug.cgi?id=301172) and
[312149](https://bugs.webkit.org/show_bug.cgi?id=312149).
These are possible explanations, NOT proof of the cause on this phone.

## Navigation candidate

Anchor the menu from the top using the dynamic viewport height, translated upward
by its own height, instead of `bottom: 0`. Retain safe-area padding, the app's font
zoom compensation, and independent tablet horizontal centering. No guessed iPhone
offset, forced scroll reset, viewport polling, or data-flow change is introduced.

Browser verification: 216 short/long-page and scroll cases, 24 viewport resizes,
Chromium + WebKit, widths 359/390/430/760, all three font sizes. Actual demo leader
view: Settings, Calendar, Zone, My Service and round trips, widths 390/430/760.
The menu stays at the bottom. Removing the upward translation fails the browser
geometry assertion (bottom 905 instead of 844). This does NOT reproduce or prove
resolution of the physical iPhone rendering defect; ask the user to update and
compare Zone and Settings before promotion to production.

## Settings cold-start diagnosis

The user then reported a 3-4 second wait when reopening the app on volunteer
Settings. Reproduced with a demo admin in saved volunteer view, both PC and mobile.
Reloading clears JS memory while retaining login/view preferences.

Even with building details deferred, `recipientBaseReady` still waits for calendar,
assignment discovery, cards/summaries, resources, return visits and sessions. None
is necessary for the personal settings shell. Authentication is a separate wait.

Add explicit opt-in `VITE_RECIPIENT_SETTINGS_READY_ENABLED=true`, requiring recipient
store mode and `RECIPIENT_NAVIGATION_READY` (which requires `ROUTE_STARTUP_READY`).
Only the existing personal-settings route allowlist may render without the shared
snapshot. It still waits for authentication and uses the authenticated profile.
Notification/profile subpages retain their own fetch and error handling. Group
name/attention badges may fill in when their existing data reads complete.

Shared read failures do not replace this local settings screen. They remain in
store state and still block affected routes when the user leaves Settings. Home,
Calendar, My Service, Zone, maps, event links and management routes do not inherit
this exemption. Saves, cancellations, assignment scope verification and all store
requests are unchanged. This reduces WAIT TIME, not the number of shared requests.

## Measured results before deployment

Real demo API, 150 ms extra delay per request, cached-session reload, two attempts:

| Settings shell visible | Before | Candidate |
| --- | --- | --- |
| Mobile Chromium | 2382 / 2379 ms | 1072 / 938 ms |
| Desktop Chromium | 2361 / 2370 ms | 847 / 860 ms |

These are browser measurements, not physical iPhone timings. The shell appears
while assignment requests remain pending; authentication is not bypassed.

## Tests and remaining confirmation

- Workspace suite: 315 files / 3355 tests passed. Focused integration tested against
  the actual demo baseline, preserving its role-preview and Zone changes.
- Authentication pending, logout, shared failure, non-settings routes and disabled
  dependencies are covered. Flags default off even in demo unless explicitly true.
- Mutation: remove early settings readiness -> two tests fail; bypass authentication
  -> two tests fail; remove personal-route restriction -> calendar test fails.
  The auth test was strengthened after an initial variant only observed the lazy
  component fallback rather than the authentication barrier.
- Build and lint checked; existing bundle-size warnings are unchanged.
- No real-device success claim. iPhone gap and reopen timing need user confirmation.

Rollback: rebuild with `VITE_RECIPIENT_SETTINGS_READY_ENABLED=false` for the settings
change. Revert the focused `.bottom-nav` CSS hunk for placement; no data rollback.
Private request traces/screenshots: `backups/bottom-nav-20261130/` (not committed).
