# Installed mobile tabs: use the measured full viewport height

- Date: 2026-11-30
- Scope: demo mobile tab shell in standalone display mode only; CSS only.
- Status: candidate tested against the device's measurements; physical confirmation pending.

## Actual device evidence

The user supplied the 0199 diagnostic report from build `20261130072604`:

| Measurement | CSS pixels |
| --- | ---: |
| Screen | 402 x 874 |
| innerHeight / clientHeight / visual viewport height | 812 |
| vh | 874 |
| svh / dvh | 812 |
| safe top / bottom | 62 / 34 |
| shell bottom / height | 812 / 812 |
| navigation top / bottom / height | 723 / 812 / 89 |

Both standalone indicators are true; iOS is **18.7**, not an assumed iOS 26.
Zoom is 1, visual offset is 0, and the new flow-layout class is active. Thus this
is not a missing update, residual navigation translation or an oversized 34px
navigation inset. The shell uses the short dvh height: 874 - 812 = 62px. That
unused extent is separate from the necessary home-indicator padding.

## Change

Override the demo tab shell height with `calc(100vh / var(--app-zoom, 1))` only
under mobile-width AND standalone media conditions. Do not add 62px, derive a
height from `screen.height`, remove safe-area padding, change install metadata,
or add viewport listeners/polling. CSS can recompute vh on orientation changes.
Normal browser mode keeps dynamic height. Non-demo layout, full-screen maps,
navigation icons, reads, saves, assignments and update flow are unchanged.

The display checker stays available to verify the physical result. Expected
normal-font phone values: shell/nav bottom **874**, nav top **785**, nav height
**89**, paddingBottom **34**. InnerHeight may still be 812; changing that browser
API value is not the fix.

## Verification

- 18 focused layout/component/privacy/font/refresh tests pass; lint and the
  integrated demo build pass.
- Chromium and WebKit: inject the reported short svh/dvh into the stylesheet
  while retaining the actual full vh. 48 cases compare the actual pre-fix source
  (`46b8e07`) and candidate, browser/standalone modes, all font sizes and scrolling.
  Before bottom=812; after standalone bottom=874; browser remains 812. Run against
  source and compressed build CSS so compression cannot silently drop the fix.
- Mutation: return only the standalone override to dvh. The browser test fails
  with the reproduced 812px bottom instead of 874px.
- Existing layout matrix: 432 cases and 24 compact-viewport/input checks against
  compressed CSS. The compact checks model resizing, **not a physical iOS keyboard**.
  iOS may shrink only the visual viewport for its keyboard; native keyboard/caret
  behavior must still be checked on the phone, not inferred from a desktop resize.

Private evidence: `backups/standalone-height-20261130/`.

## Release

Use the latest integrated public-demo source and preserve its other work. Deploy
only to demo through the single verified-artifact path. Leave production unchanged.
Rollback is the standalone CSS override only; no data or cache reset is needed.

Physical confirmation remains necessary: the modeled geometry establishes the
height-selection bug, but does not emulate the installed iPhone compositor.
