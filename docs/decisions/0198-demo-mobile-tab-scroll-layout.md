# Demo mobile tabs: separate page scrolling from navigation

- Date: 2026-11-30
- Status: demo deployed; physical iPhone confirmation required.
- Scope: mobile layout only. No database, read/cache, assignment or save changes.

Physical follow-up: the user's subsequent screenshot still shows the gap, now
on Settings too. This candidate did not resolve their device. See
[0199](0199-local-iphone-layout-diagnostics.md); measure the actual installed
viewport before changing layout again.

## Why another change

The user confirmed updates now arrive, but the installed iPhone demo still has
the oversized bottom gap. Their existing screenshots show Zone displaced above
the home indicator while Settings is normal. The top-anchor attempt (0193) and
standalone-inset cap (0196) did not resolve the physical report. Do not describe
either as a successful device fix or require the same screenshots again.

Both routes use the same navigation component and stylesheet. Desktop WebKit
does not reproduce the original installed-phone defect. WebKit reports
[301172](https://bugs.webkit.org/show_bug.cgi?id=301172) and
[312149](https://bugs.webkit.org/show_bug.cgi?id=312149) describe related viewport
and fixed-element problems, but do not prove this device's cause.

## Candidate

Only demo builds use a viewport-height flex shell for mobile tabs. The route
content is the shrinking, scrollable first row; navigation is a non-shrinking
normal-flow second row, not a separately viewport-anchored fixed layer. The same
shell serves Home, Calendar, My Service, Zone, Assignment and Settings. Full-screen
maps remain outside this shell. Desktop and non-demo document scrolling remain
unchanged. Existing safe-area padding and font zoom are retained.

Changing pathname resets only the inner scroll offset. Query changes do not reset
it, and the wrapper does not key/remount children or discard drafts. The existing
pull-to-refresh ancestor check already supports inner scroll containers; an added
test protects it. No interval, viewport polling, extra API request or cache change.

## Verification

- Whole workspace: 321 files / 3,449 tests pass; focused layout, scroll gesture and
  font guard tests: 14 pass. Lint and integrated demo build pass.
- Chromium + WebKit: 432 layout cases with short/long/short content, widths
  359/390/430/760, all three font sizes, normal/oversized injected insets, plus 24
  compact-viewport/input checks. Both source and compressed build CSS tested.
  These simulate layout and resizing, NOT a real iOS keyboard or installed PWA.
- Existing non-demo layout: 408 cases and 24 viewport resizes pass.
- Mutation checks: change normal-flow nav to fixed, or remove the inner scrolling
  constraint; each fails the browser assertions.
- The first local integrated build failed: CSS compression removed `translate:
  none` while preserving the earlier translated fixed-navigation rule. The menu
  appeared 61px too high. This was found before publication and corrected using
  a scoped custom-property offset. Compressed-CSS tests now guard the deployable
  output, not just source. This new candidate bug is NOT asserted to be the cause
  of the user's earlier screenshots.
- Real demo API, WebKit, read-only business requests: 14 screens across volunteer,
  leader and admin views pass. Scroll-to-bottom keeps nav stationary, new path
  resets inner scrolling, Settings manual update check still works. Also checked
  widths 359/430/760 and short landscape height. No page errors. Test account login
  is allowed; no visit, assignment, user-profile or other business records changed.

Private evidence: `backups/mobile-tab-layout-20261130/` (not committed).

## Release and rollback

Preserve the exact live demo source and its separate role-preview/Zone work;
apply only this patch, verify its prebuilt files, then publish through the single
demo deployment tool. Production remains unchanged. To roll back the candidate,
revert the focused layout component/wiring/styles and rebuild the demo, preserving
the working update UI. No user-data rollback or reinstallation is needed.

Do not promote to production until the user confirms the installed phone's
Calendar/Zone spacing and scrolling. Browser geometry alone is not that proof.

## Published demo

- Code: `b581ac1`; build stamp `20261130070730`.
- Deployment: `dpl_DT5We8kQtpbNuufgxxfSkeDVFXRJ`.
- Artifact: `d2144845b9022251895cb4670b1dc2e0725df8ee666d93bb1426a0d98c95d6e2`.
- Public HTML, worker, JavaScript and CSS: all 30 files byte-match the tested build.
- Public read-only WebKit check repeats all 14 role-specific screens and three
  viewport sizes successfully; manual update check and running build agree. No
  page errors or failed business requests. One canceled Vercel analytics script
  request is recorded separately; do not describe the entire network as fault-free.
- Production remains `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`, unchanged.
