# Calendar first-connection gap recovery

- Date: 2026-11-30
- Status: demo deployed; production unchanged. Review 0206 withholds approval
  until restaurant/informal assignment recovery is included.
- Scope: calendar/assignment subscription only. No DB migrations or layout changes.

## Why

0204 reproduced a write before PostgreSQL change subscription readiness that
was absent from the initial snapshot and never delivered as a row signal.
WebSocket channel SUBSCRIBED precedes the system postgres_changes/ok message.
The shared legacy helper intentionally skipped first-connect recovery, and a
normal calendar recovery could reuse an in-flight, pre-connection response.
Calling the same recovery earlier would not close this gap.

## Decision

`VITE_CALENDAR_INITIAL_RECOVERY_ENABLED` uses the standard
`(flag ?? VITE_DEMO_MODE) === 'true'` opt-in. Explicit false disables it even in
demo; unset production remains unchanged. The demo build explicitly enables it.

- Attach a calendar-specific system listener before subscribing. Recover once
  on PostgreSQL readiness, including the first connection. SUBSCRIBED alone
  does not trigger recovery. Duplicate ready messages do not trigger again;
  channel errors/timeouts/close or PostgreSQL error reset the ready state.
- Batch readiness recovery with the existing two-second row-signal debounce.
  Readiness always requires full scope reconciliation, never the metadata-only
  shortcut or participant-only patch. Ordinary subsequent participant signals
  retain their narrow path.
- App forwards `connection-ready` as `realtime:calendar-ready`. The store waits
  for pending calendar reads, then issues a new calendar read. A read started
  before readiness cannot be reused as the repair. Recipient work still uses
  its serialized queue and existing assignment/scope reconciliation.
- Recheck owner and personal-settings state after waiting. Logged-out owners
  do not start another read. Personal settings mark changes dirty and recover
  on return to business screens, rather than eagerly reading business data.
- Dispose both system callbacks and scheduled work on cleanup. Other realtime
  hooks keep the original helper; this is not a global subscription rewrite.

## Verification

Final demo-source build passes and its full suite passes: 322 files, 3,491 tests.
The workspace's earlier full run passed 3,478 tests before the final wait test;
the demo retains extra pre-existing tests/features, so these totals differ.
Changed-file lint passes. No production DB requests are used by unit tests.

Coverage includes delayed initial reads, cancelled/replaced A-team assignments
with B-team preservation, duplicate readiness, reconnect, explicit false,
production opt-in, settings deferral, logout, and refresh failure followed by
manual retry without clearing previously displayed data.

Isolated mutation results (each mutation restored before the next):

| Removed/broken behavior | Failed tests |
| --- | ---: |
| First ready recovery | 4 |
| Wait for PostgreSQL, not channel join | 3 |
| New read instead of pre-connection response reuse | 4 |
| Wait for initial calendar reads | 2 |
| Clear the disposed hook's pending timer | 1 |

## Real demo DB and WebSocket test

Use disposable event with A/B teams and three existing card IDs. The observer
uses the candidate useStore/useCalendarRealtime; another authenticated client
updates A's card or cancels A. The observer's actual channel subscription is
held until after that transaction commits. No row callback is manually fired.
Release the real subscription, receive actual PostgreSQL readiness, and assert
one catch-up produces the new state while B's member/card remain unchanged.

Eight cases pass: Calendar/My Service x reassign/cancel x normal/slow HTTP.
Slow cases delay responses 1,200ms and additionally hold an old calendar
response across the write and connection readiness. The fixture is deleted
and absence checked. This is actual DB/realtime with a hook harness, not two
physical phones or a claim that every browser failure mode is covered.

The first implementation also passed data assertions but superseded the slow
Calendar startup and made it retry. Waiting for pending calendar reads removed
that retry: Calendar totals fell from 17 to 14 in that slow fixture. Final
totals are 14 for Calendar (3 initial + 11 reconciliation) and 28 for My Service
(18 initial + 10 reconciliation). During slow My Service startup seven initial
requests start after the phase boundary, so its phase split is 11+17, not a
larger total. All cases have exactly one readiness recovery and no replayed
pre-connection row signal.

## Cost and limits

This is a correctness fix, not a request-reduction feature. A new connection
now adds one reconciliation even when nothing changed; it can consist of
multiple API requests, not just one request. It is not repeated on ordinary
route navigation while the same subscription remains alive. Broad assignment
scope checks remain intentional. Do not describe this as eliminating startup
reads or removing all repeated queries.

If that read fails, existing error handling and manual/foreground recovery
remain; there is no unbounded retry loop. A connection that never becomes ready
cannot provide realtime updates. The currently displayed pre-repair snapshot
can briefly be old while catch-up runs; stale responses must not overwrite a
completed newer repair. Initial-load failure handling is unchanged.

Private evidence: `backups/calendar-connection-20261130/` includes candidate
source, build/config, request phases, fixture cleanup, mutations and browser
checks. `live-before-join-wait.json` records the successful but extra-query
intermediate implementation rather than concealing that iteration.

## Rollback

Rebuild demo with `VITE_CALENDAR_INITIAL_RECOVERY_ENABLED=false` to restore the
legacy first-connect behavior. This reopens the known missed-change gap; do not
use it as a permanent fix. No stored data needs reverting. Keep
`VITE_MOBILE_TAB_LAYOUT_ENABLED=false` and all unrelated flags unchanged.
Production rollout requires a separate review/approval.

## Published demo

- Code: `f35a152`.
- Deployment: `dpl_3GWAo8UhpHBzVvZFaRrML8ixpERV`.
- Build: `20261130120310`.
- Artifact: `bbc8f67059acd87e7de0f1e41a4f1d5294b6bc0d2f32e289a9f19bc801d53f78`.
- All 31 public HTML/worker/manifest/JS/CSS files match the verified artifact.
- Only the new demo flag is changed remotely. Production remains
  `dpl_2bjBJedjN6ee4kawo5r7wgCq9Jyn`; normal-flow navigation remains disabled.
- The compiled candidate was exercised with an actual volunteer login in
  WebKit at 390x844. The browser audit now waits for PostgreSQL readiness plus
  3.5 seconds of quiet, longer than the two-second debounce. An earlier
  1.5-second quiet period attributed catch-up to the next route incorrectly.
  Settled cold My Service measures 34 requests versus 24 before this fix.
  Second Calendar/My Service circuit adds no requests within the cache window.
  No building/history body reads occurred on those lightweight screens.
- Public-demo WebKit login (admin account in leader view) passed cold My Service
  and Zone plus Home/Calendar/My Service/Zone/Settings navigation. Actual
  PostgreSQL readiness was observed, API responses succeeded, and there were
  no page errors or prohibited business writes. Fixed footer checks passed at
  the top/bottom of each page; the public Settings screenshot was inspected.
  Leader cold My Service/Zone are 23/29 requests, up by three each from 0204's
  20/26. That non-recipient catch-up is one calendar read consisting of three
  API calls. No physical iPhone or separate leader-account login was performed.
