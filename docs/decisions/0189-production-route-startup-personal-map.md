# 0189: Route Startup and Personal Map Retention Production Release

Date: 2026-11-30 (Asia/Seoul)
Status: production promoted; public artifact and startup smoke verification passed.

## Approval and Scope

User requested independent review, then production deployment if clear, and
explicitly selected both stages: route-ready startup (205d6e4, 0187) and personal
map retention (84dbf5e, 0188).

- Ready mobile base screens stop waiting behind the boot screen for territory
  data they do not display. Territory failure stays local with a retry action.
- A recipient's strict personal card/informal map route keeps the existing store.
  Each warm entry still verifies assignments, sessions and resources. Returning
  to My Service no longer reconstructs that store.
- Existing assignment changes/cancellation, other teams, recent ended-session
  grants, stale-response protection and logout guards remain in place.
- This does not promise zero requests or instant entry into the map. Initial
  request count is not reduced by the startup change.

No DB migration, business data writes, new permissions or persisted device cache.
The read-only demo browser measurement does not constitute a new live two-device
write/cancel test. Automated tests cover those state transitions.

## Integration

The exact prior production source, not the demo branch or dirty shared main, is
the baseline. Only the approved two-stage source diff is applied. App and App tests
preserve production's existing role-preview integration; their adjusted differences
were compared against the prior production source before use. All other existing
production source/public files, dependencies and configuration remain unchanged.

Previous production: `dpl_Evczn9SgUZU9Jr8pLChgfaFieDje`.
Reviewed follow-up demo: `dpl_CJH9sx7ooEfaGXgdu8UrhYNviDJ2`.
Its 23 public execution files match the verified demo artifact. The production
transition must not change this demo deployment.
Shared main and other worktrees are not modified.

New build flags:

- `VITE_ROUTE_STARTUP_READY_ENABLED=true`
- `VITE_PERSONAL_MAP_RETENTION_ENABLED=true`

Verified in the existing production build profile: recipient mode, territory
realtime, scoped visit history, history recovery, shared-read freshness and
shared-read failure guard are all true. The release also verifies downloaded
remote settings before promotion. Other remote environment entries must match
the prior production record exactly.

## Verification

The first separate-context review found two P2 issues: desktop missing-focus
fallback and incomplete cold-map session proof with two optional guards disabled.
Both were corrected in `441b3f6` before production, with regression tests.

- Desktop fix: 25 adjacent tests pass; removing the new projection makes both
  targeted regressions fail. Restored focused file: 15 pass.
- Cold session proof: both newly added configurations fail before the fix; after
  the fix, all three cold-map tests pass, including successful retry.
- A second, independent reviewer checked the corrections and adjacent behavior:
  431 tests across seven files pass, with no remaining blocking findings.
- Production build includes both flags true, the existing production DB/map/push
  settings and the corrected guards. No demo DB hostname is in the bundle.

- Final exact-production suite: **3,317 tests / 313 files passed**. Lint,
  TypeScript and production build passed.
- Updated exact-demo focused suite: **406 tests / three files passed**; build
  passed. Independent final review ran the broader adjacent coverage above.
- Repeated actual demo DB/browser verification on the corrected public demo:
  personal card round trip 24 + 1 requests, informal 22 + 1 on both laps, including
  the slow lap. Failure/retry and cold-map checks passed; unexpected page/request
  errors and business writes were absent. Evidence: `demo-reviewed-live/result.json`.
- Downloaded production settings confirm both new flags and all six listed
  prerequisites are true. No other remote environment entries changed.

## Production Deployment

- URL: https://chinese-territory-app.vercel.app
- Deployment: `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`
- Approved code: `205d6e4`, `84dbf5e`, corrective follow-up `441b3f6`.
- Artifact SHA-256: `18da637a75699803ad35809e71299c9ed92aba92aa0adc765f3a132d1658d32c`.
- Created with `--skip-domain`; staged HTML/service worker/manifest/JS/CSS, 25
  files in total, matched the tested local artifact before promotion.
- After promotion, all 25 files served at the production URL also matched.
- Production deployment ID and remote flags rechecked; demo deployment and both
  projects' automatic-deployment-off settings remained unchanged.

- WebKit 390px and Chromium 1440px each opened home/calendar/my-service/zone/map/
  assignment/settings: 14 route entries returned the expected production login
  screen, with no page errors, failed static assets, horizontal overflow or DB
  writes. Screenshots and `smoke.json` are in the release record.
- Logged-in production business flows and installed-phone PWA update are not
  included in this unauthenticated smoke. Actual map behavior was verified on
  demo; production activation is evidenced by remote flags and matching build bytes.

## Rollback and Limits

Backups are in ignored, restricted `backups/personal-map-production-20261130/`:
prior deployment/settings, exact source hashes/archive, build profile/artifact,
deployment tool and verification records. The prior artifact remains in
`backups/committed-production-20261130/`.

For a complete rollback, restore previous production deployment
`dpl_Evczn9SgUZU9Jr8pLChgfaFieDje`. No DB restoration is needed. Alternatively,
disable either new build flag and rebuild/redeploy; the two features are separate.
Environment changes alone do not alter installed app bytes.

Use the usual installed-app update prompt. Public asset/startup checks do not
prove that every installed phone has updated or replace an authenticated production
volunteer round trip. Do not infer production egress savings from demo request counts.
