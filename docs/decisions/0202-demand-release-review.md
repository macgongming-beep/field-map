# Demand-read release review and production gates

- Date: 2026-11-30
- Status: production deployed and public artifact verified.
- Scope: 0191/0192/0194-0201, no DB or business-data migration.

Production device follow-up: the normal-flow footer clips below the screen.
See [0203](0203-production-bottom-nav-rollback.md) for layout-only rollback;
the read optimizations remain enabled. The modeled layout pass below is not
evidence that the deployed phone layout is correct.

## Review and integration

Re-review by the implementing agent, not a claim of an external reviewer.
Use the exact previous production source, not the entire divergent demo branch.
Preserve production role-preview, together-assignment and existing group features.
Keep abandoned-entry ownership, flags-off cancellation freshness, detail gates,
recipient scope checks and existing write recovery.

Found and fixed one integration defect: PC shared assignment labels requested
restaurant names only for the representative event. Together assignments can
contain other source events. The label lookup and team projection now share
the same source-ID helper. A regression test includes the other source event
and an unrelated event, and verifies only the relevant building is requested.

The physically confirmed mobile flow layout gets its own production opt-in:
`VITE_MOBILE_TAB_LAYOUT_ENABLED`. Unset follows demo, explicit false restores
document scrolling. It does not change the measured standalone vh fix.
The native safe inset, font zoom compensation and update fixes remain.

## Candidate verification

- Exact integrated production source: 322 files / 3,476 tests pass; build and lint pass.
- Six deliberate mutations are detected: flags-off full-calendar freshness,
  abandoned-entry ownership, same-plan identity, demo-only layout, ignored false,
  and representative-event-only restaurant labels.
- Production-mode flags with only DB credentials switched to demo: actual API,
  WebKit mobile 390px and desktop 1440px. Mobile month needs 9 requests, scoped
  My Service 24; neither entry prefetches buildings/history. Desktop calendar
  keeps its existing full path (53 requests). These are fixture-specific counts.
- Mobile detail remains hidden while its restaurant assignment response is held;
  opens after release. No page errors or unexpected business writes.
- Actual demo DB and realtime, separately authenticated writer/observer:
  Calendar and My Service, normal and 1200ms delayed replies. Cancel team A,
  preserve team B's member/card, re-add A. Four scenarios pass, fixture deleted.
  Hooks run in JSDOM, not two physical phones. Full cancellation recovery remains.
- Chromium: hold first Calendar response, move to My Service, delay responses
  600ms. 40 total requests, 10 calendar requests; periods/resources each once.
  No further requests during four seconds after completion. This is not a
  typical latency estimate. Navigation during loading is programmatically sent.
- Production-mode demo profile, WebKit: manual update check/running build work;
  Settings/Zone remain aligned at 359/390/430/760px. Repeating the measured
  812px dvh / 874px vh model gives all five tabs y=785, height=89, bottom=874.
  No page errors or failed requests. Screenshot inspected. This is modeled
  geometry, not another physical iPhone confirmation.

Validation caveats: the first realtime run timed out waiting for refresh completion;
instrumented rerun observed the real signals and all four scenarios passed without
an app-code change. Its precise transient cause is not established. An initial
request-count run overlapped the fixture writes and failed a no-new-request assertion;
the isolated run above passed. Initial test runs exposed a missing test-only PWA
alias and three PGlite timeouts under concurrent load. After restoring the alias,
the full suite passes at two workers without increasing timeouts. Do not conceal
these as application fixes or use the overlapping counts as savings evidence.

Private evidence: `backups/demand-release-20261130/`.

## Flags and rollback

Verify these existing prerequisites before release: route startup readiness,
personal map retention, recipient store/card scope, scoped visit history/recovery,
visit realtime queue, territory realtime, shared-read freshness/failure guard,
calendar window/navigation reuse. All twelve are true in the production profile.

Enable only:

```
VITE_RECIPIENT_NAVIGATION_READY_ENABLED=true
VITE_RECIPIENT_BUILDING_DEMAND_ENABLED=true
VITE_RECIPIENT_MAP_VERIFY_REUSE_ENABLED=true
VITE_RECIPIENT_SETTINGS_READY_ENABLED=true
VITE_SETTINGS_READ_DEMAND_ENABLED=true
VITE_ENTRY_READ_DEMAND_ENABLED=true
VITE_MOBILE_TAB_LAYOUT_ENABLED=true
```

These are build-time settings. Disabling a feature requires rebuilding and
deploying; it does not change existing clients until update. Turn off entry
demand to restore eager Calendar/My Service startup. Settings demand restores
eager settings reads when off; recipient building demand restores the previous
recipient building scope. Keep cancellation/ownership fixes in either mode.
The map-proof reuse flag controls reuse, never authority to skip revocation checks.
Layout is independent of data reads. No records require restoring.

Immediate whole-release rollback: promote prior deployment
`dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`; also restore the seven new environment values
before any subsequent build. Do not rebuild the prior source with new flags and
assume that is byte-identical. Keep staged and previous artifacts archived.

## Remaining work

Zone summaries before deferring its history/details; repeated My Service scope
checks; common notification badge ownership; foreground reads limited to current
consumers. Do not extend cache lifetimes or drop assignment checks as shortcuts.
Authenticated production business mutations are not part of release smoke;
the actual write/cancel scenarios use demo only.

## Production outcome

- Follow-up code: `539e5fd`; integrated source and prebuilt archives retained
  privately with hashes of every production source file.
- All twelve prerequisite flags rechecked; only the seven listed flags added.
- Staged deployment `dpl_GqEnDMcE8w3TCd8Sau8ddfQdqPzj` verified before promotion.
- Artifact: `4ee18ae681eb42dfe5c3d9e5ee8d77947a9be6807e801a4eb831377764457717`.
- Running production build: `20261130104457`.
- All 25 public HTML/worker/manifest/JS/CSS files match the tested output.
- Public WebKit 390px and Chromium 1440px: seven routes each redirect to the
  login screen correctly, no page errors, failed assets or business writes.
  This is an unauthenticated deployment smoke, not an authenticated production
  save/cancel test; those flows were exercised against actual demo DB above.
- Demo remains `dpl_nPMYMYqJtTyb6GksA3vxNf7vxDoP`; no DB migration or production
  record changes. Automatic Git deployments remain disabled for both projects.
- Installed clients need the usual explicit update. Physical confirmation of
  the earlier layout fix is from the user; this exact integrated production
  release has browser/model verification, not another physical-device test.
