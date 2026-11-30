# Demo fixed navigation and next read audit

- Date: 2026-11-30
- Scope: demo configuration and previously reviewed navigation gate; no production or DB schema changes.
- Status: demo published; production unchanged.

## Preserve the working footer

The user confirmed 0203's fixed-bottom production layout works. Copy only the
already-reviewed MobileTabLayout gate and its tests into the exact current
demo source, preserving its separate role-preview/group/Zone changes. Build
with `VITE_MOBILE_TAB_LAYOUT_ENABLED=false`. Do not restore the normal-flow
100vh shell or roll back the unrelated demand-read improvements.

## Concrete configuration drift

Production already enables these reviewed optimizations, but the public demo
artifact's build environment left both unset:

- `VITE_SERVICE_CALENDAR_REUSE_ENABLED`
- `VITE_RECIPIENT_DISCOVERY_REUSE_ENABLED`

Both require explicit true; they do not inherit demo mode. Enable them in the
candidate and remote demo settings. Do not copy every production setting:
other demo opt-ins intentionally differ, and most unset flags inherit demo
mode. In particular demo cart applications remain enabled, unchanged.

Fresh, complete personal-calendar results can supply the all-team assignment
data for the same read operation. This does not authorize a scope from an old
cache or skip server checks for cancellation/assignment changes. See 0120 and
0159 for the original implementation and review.

## Measured effect

Actual volunteer login, compiled before/after candidate, same demo API, WebKit
390x844. Read-only route navigation; no production requests or business writes.

| Scenario | Before | After | Decoded response bytes before/after |
| --- | ---: | ---: | ---: |
| Cold My Service | 27 | 24 | 39,763 / 34,708 |
| First Home -> Calendar -> My Service return | 14 | 11 | 21,646 / 16,591 |

The three removed requests are a duplicate calendar body, card assignments,
and assignment-card links: 5,055 decoded bytes total. These are not compressed
wire bytes or a production monthly savings estimate. On the second short
Calendar/My Service circuit there were already zero new requests. Do not claim
those zeroes for expired caches, foreground recovery or assignment edits.

Two service-session reads are not duplicates: the display list is recent own
sessions, while scope discovery also covers older active sessions and recent
sessions without service dates. Keep both until a replacement preserves those
contracts. Scope reads for sessions, card assignments, return-visit card IDs
and restaurant assignments remain present after this configuration correction.

## Verification and limits

- Build passes; 13 layout/update tests and 504 focused store/recipient/settings/
  calendar tests pass. This is targeted coverage, not a fresh full-suite run.
- Actual volunteer plus admin account in leader/admin views: route clicks,
  short/long pages, scroll at top/bottom, footer fixed to viewport bottom.
  Home/settings screenshots inspected. This is browser emulation, not another
  physical installed-iPhone verification. Admin's tab is Assignment, not My
  Service; its audit was rerun after correcting the harness selector.
- Live two-client fixture: shared A/B teams, cancellation while Calendar detail
  promotion is running, and My Service cancellation/reapplication. Assert the
  other team's member/card remain, including delayed HTTP responses (1,200ms).
  Only disposable demo events are mutated; cleanup is checked.
  All four ready-connection cases passed; the fixture was removed successfully.
- Initial live attempts did not receive mutation signals despite channel
  SUBSCRIBED. Instrumentation then showed PostgreSQL subscription readiness
  arriving during the cancellation phase in a failing My Service case. The
  functional test now waits for that readiness before mutating. Do not count
  that as proof that the app's first-subscription gap is fixed: the existing
  recovery helper skips first-subscription catch-up. Audit this separately.
  The first uninstrumented failure's cause cannot be assigned conclusively.

Private evidence: `backups/demo-nav-restored-20261130/`, including the failing
`live-before-postgres-ready.json`, request rows, geometry and screenshots.

## Next structural targets, not implemented here

1. Initial live subscription gap: compare initial read completion and actual
   PostgreSQL readiness; recover changes once without a permanent extra full
   refresh. Include cancel-before-ready and disposed-account tests.
2. Mobile Zone list summaries. Cold Zone still reads buildings and one-year
   visit history even without Statistics. AdminMobileZone computes house/shop
   and needs-visit building counts, restaurant counts, and last-visit date per
   card. Current card summaries lack those fields. Introduce equivalent list
   summaries before removing detail reads; keep restaurant/map/edit gates and
   test invalidations, cancellation and date cutoff. PC detail tools remain
   outside that first change.
3. Notification ownership. Warm Home/Settings/Zone navigation still requests
   the notification feed when the header mounts. A shared snapshot needs
   account isolation, read-state invalidation and full-panel hydration tests;
   do not simply extend cache lifetime.

The leader measurements use an admin account's leader preview. Zone cold
building/history responses were 24,531/948 decoded bytes in that demo fixture.
They are evidence of a remaining dependency, not estimates of production load.

## Published demo

- Deployment: `dpl_864LtrUF3dikmPe4p6rjmbRyLnAD`.
- Build: `20261130113029`.
- Artifact: `c3ccd95fb5f76e60694e798dc90e14e652c29a407eb3c384d548453c5fd11086`.
- All 31 public HTML/worker/manifest/JS/CSS files match the verified candidate.
- Public-demo WebKit login with admin's leader view passed cold My Service,
  cold Zone, then Home/Calendar/My Service/Zone/Settings navigation and footer
  checks at both scroll extremes. No page errors, failed API responses or
  prohibited business writes. Public Home screenshot also inspected.
- Production remains `dpl_2bjBJedjN6ee4kawo5r7wgCq9Jyn`, build `20261130110917`.
- Remote demo settings changed only for the three flags listed above. No
  production environment or DB schema changes, no automatic Git deployments.
- Reverting either reuse flag restores its prior demo path. Keep the layout
  flag false; reverting the complete demo artifact would reintroduce the
  normal-flow layout that was deliberately removed.
