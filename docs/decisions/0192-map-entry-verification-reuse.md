# Reuse fresh assignment proof on recipient map entry

- Date: 2026-11-30
- Status: demo deployed and public checks passed; production unchanged
- Follow-up to 0191; no schema or permission changes.

## Cause and change

The complete service calendar is fetched on every map entry, but the demo's older
service-calendar reuse flag was off. Metadata discovery then read assignments,
linked cards and events again; detail scope verification repeated those three
reads a second time. An initial snapshot clock was also fetched on a path whose
successful delta recovery already uses its own clock.

`VITE_RECIPIENT_MAP_VERIFY_REUSE_ENABLED=true`, with recipient building demand,
reuses only this map entry's successful complete service-calendar read. It does
not use a cached display/month window or an earlier entry's proof. The user in
the service scope must match the recipient. All teams remain in the calendar;
the recipient reader still derives only the current person's assigned cards.

Scope verification, building-ID reconciliation, change signals, boundaries,
history completeness and pending-write guards remain. A changed or failed scope
still takes the fresh scoped-snapshot path. Its baseline clock is acquired before
building bodies, not omitted. Successful recovery keeps its existing watermark
and needs no redundant upfront snapshot clock. Saves, foreground and realtime
paths do not opt into this navigation-only change.

This is explicit opt-in (unset/false stays old behavior), and only applies when
recipient building demand is active. Production was not enabled or deployed.
Rollback: false and rebuild/redeploy, leaving 0191 detail demand intact.

## Tests

- Full workspace: 3,334 tests / 314 files pass; build/lint pass. First overloaded
  suite run timed out one unrelated PGlite prerequisite test; that test passed
  alone, and the complete suite passed with four workers (no timeout relaxation).
- Exact demo integration: 417 focused tests pass and build passes.
- Four mutations caught: ignoring explicit false, treating a month as complete,
  discarding the new complete-calendar reuse, omitting fallback snapshot clock.
- Deferred responses prove the map stays closed while its fresh calendar or
  revocation verification is pending. Changed scope removes the old buildings;
  other team's applicants stay visible. Month scope uses independent discovery.
- Actual demo DB/React-store harness repeated slow save/cancel with a temporary
  building/unit, second DB connection and real realtime signal. Cancellation stays
  absent after return; all existing team assignments unchanged; fixture removed.
  No production writes. This is not two physical phones or browser save clicks.

## Browser measurements

Actual volunteer, same demo data, Chromium mobile, 150ms added per API request.
Before: live 0191. After: integrated candidate assets under the same demo origin.
Run sequentially after removing test fixtures to avoid mixed workloads.

| Metric | Before | After |
| --- | ---: | ---: |
| First map visible | 2.797s | 1.793s |
| Repeat map visible | 2.789s | 1.286s |
| Repeat map requests, including post-display recovery | 29 | 22 |
| Repeat building/unit detail GETs | 0 | 0 |
| Repeat observation including idle wait | 4.026s | 2.572s |

Correction to 0191 wording: the approximately four seconds included requests
observed after the map appeared and a 700ms quiet-period wait in the harness.
The new `readyMs` measures actual shell visibility separately. This remains a
single-run synthetic-delay sample, not a guarantee of mobile network performance.
The map showed the same 1 card / 16 units, tiles and pins. No page errors.
A concurrent save/cancel run also made the map recover changed details (as needed),
so those measurements are not used as the no-change benchmark.

## Separate layout report

User also reported an enlarged bottom section on Calendar/Zone but not Assignment.
Public demo checks at widths 390/430/760: bottom navigation is 61px on Chromium,
76px on WebKit with largest font (1.25 zoom), consistently on all three routes.
The user's currently open in-app Calendar tab was also inspected without navigating
or updating it; its menu appeared normal, with an update prompt above.
The reported enlargement has not been reproduced, so CSS was not changed on a
guess. Requested clarification/screenshot to distinguish navigation from the
content/list section, and PC from installed iPhone PWA. This issue is not marked fixed.

## Evidence

Ignored `backups/map-verify-20261130/`: exact source, mutation results, full test
log, before/after browser network reports/screenshots, live DB harness results,
layout measurements. Public deployment byte verification is recorded after publish.

## Published demo

- Code `64bb4d0`; deployment `dpl_3i7zbHWR44umtZWCnsjVvAio3sZw`.
- Artifact `b5ca0d39e00df88d1dd54c74ecd63afd4228e9b86226d195e78c58d529c35756`;
  public index, worker and JavaScript assets (23 files) byte-match the tested build.
- Production remained `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`.
- Public repeat map: 1.796s visible, 2.623s including observation, 22 requests,
  zero detail GETs, same card/unit count and no page errors. This second sample
  illustrates timing variability; do not promise exactly 1.3s for every return.
- Bottom-section report remains unresolved, with clarification requested.
