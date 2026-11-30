# Production bottom-navigation regression: layout-only rollback

- Date: 2026-11-30
- Status: layout-only rollback deployed; user confirmed the restored layout works.
- Scope: one build-time flag, no application source or DB changes.

## Physical report

After 0202 production rollout the user reports the footer is below the visible
screen and only becomes fully visible after scrolling. The screenshot shows
the Home navigation icons clipped by the lower edge. This is a production
regression, not an update failure, and must not be dismissed because modeled
browser geometry passed.

0202 enabled normal-flow navigation and the standalone 100vh shell. A layout
viewport taller than the visible area can place this footer offscreen. The prior
812/874 model treated the larger height as the desired visible extent. That was
not adequate coverage of the production phone state. The exact compositor and
viewport state of this new report has not been captured; do not claim a new
universal iOS sizing formula or another physical verification.

## Recovery

Rebuild the exact deployed source with only
`VITE_MOBILE_TAB_LAYOUT_ENABLED=false`. This restores document scrolling and
the existing `position: fixed; bottom: 0` navigation. Keep update visibility,
all six newly enabled read optimizations, other production flags and data.
Do not revert the entire release or change DB state.

The disabled-layout CSS still has native safe-area/zoom handling; this is not
a promise that every historical spacing problem is resolved. It removes the
new normal-flow/full-vh dependency responsible for the changed placement.

## Verification

- The candidate source hashes exactly match the previous production source.
- Build succeeds, only the layout flag differs in build values/remote settings.
- 24 targeted layout/update tests pass, including explicit false.
- Chromium/WebKit real candidate CSS, fixed-layout fixture: 408 cases plus
  24 viewport resizes pass across content lengths, scrolling, font zoom and
  injected safe-area sizes. This is browser coverage, not physical PWA proof.
- Stage, compare artifacts, promote, compare public assets. Existing clients
  require explicit update to use the restored layout.

Private evidence: `backups/nav-rollback-20261130/`.

## Follow-up boundary

Keep the experimental layout off in production. Any future re-enable requires
testing both smaller and larger visible/layout viewport relationships, actual
installed-app cold start/resume and affected-device confirmation. A synthetic
model matching one earlier report is insufficient. Demo remains unchanged
during this emergency production rollback.

## Published recovery

- Deployment: `dpl_2bjBJedjN6ee4kawo5r7wgCq9Jyn`.
- Build: `20261130110917`.
- Artifact: `4f6ff45230944aa0b7ecb6a58f7f380e8d5f9bfa1a6913e5fb0fac64476a048e`.
- All 25 public HTML/worker/manifest/JS/CSS files match the verified artifact.
- Build values differ from 0202 only in `VITE_MOBILE_TAB_LAYOUT_ENABLED=false`.
  Remote environment check confirms other settings are unchanged.
- No DB changes. Demo deployment remains unchanged.
- Public WebKit/Chromium seven-route unauthenticated smoke passes without page
  errors, missing assets or business writes. This does not verify a logged-in
  physical phone's footer; the restored fixed layout was browser-tested above.

## User confirmation and demo follow-up

The user subsequently reported that the restored layout works and requested
the same check on demo. See 0204 for the separate demo build and query audit.
Keep normal-flow navigation disabled; this confirmation does not establish a
universal viewport-height formula.
