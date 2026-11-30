# Installed iPhone layout: measure before another workaround

- Date: 2026-11-30
- Scope: demo-only, explicit-click, local display diagnostics.
- Status: original bottom-gap issue unresolved on the physical iPhone.

The user returned actual measurements: iOS 18.7, vh=874, svh/dvh=812, shell/nav
bottom=812, safe bottom=34. See [0200](0200-installed-tab-viewport-height.md) for
the targeted height-selection fix; no additional screenshot was required.

## Evidence

After 0198 the user supplied another screenshot. Settings now also shows the
large blank area below the navigation icons. The previous candidate must NOT be
described as a physical-device fix. Repeated desktop browser success has not
reproduced the device behavior.

The image alone cannot separate a tall navigation padding area from an app
viewport ending above the physical screen. It also does not display the running
build. WebKit reports [313800](https://bugs.webkit.org/show_bug.cgi?id=313800) and
[316008](https://bugs.webkit.org/show_bug.cgi?id=316008) discuss standalone viewport
and install-time configuration problems. They are hypotheses, not a diagnosis of
this phone. Do not add a guessed screen offset or require reinstallation.

## Decision

Stop changing layout until the device's actual measurements are available. Add
an explicit `Check display` control immediately below the Settings profile in
demo only. It reads the running build, both standalone indicators, iOS version
when available, screen/inner/client/visual viewport dimensions, font zoom,
viewport-unit probe heights, safe-area insets, shell/content/navigation bounds
and navigation styles. Independent quantities stay independent in the report.

Measurement happens before rendering the results. Temporary probes are hidden,
outside document flow, under the zoom root, and removed in `finally`. There is no
polling, network request, telemetry, persistence, DOM text/HTML collection, URL,
query, account identity, address or session-token read. Results can be copied by
the user; clipboard failure selects the read-only text without false success.
The component and measurement function each enforce the demo-only guard.

The existing layout, update flow, cache, data reads and writes are unchanged.
This is diagnostic instrumentation, not another claimed fix. The next step is to
interpret the user's copied report and reproduce its measured failure condition.

## Checks

- Focused component/privacy/clipboard/production-off, font and translation tests:
  12 pass. Lint and the integrated demo build pass.
- Removing either the component or collector demo guard fails the production-off
  test. Both mutation runs used a disposable integrated copy and restored it.
- Use the same live-demo source preservation and single explicit deployment path
  as 0198. Production must remain unchanged. Device confirmation is still pending.

Private evidence: `backups/layout-diagnostics-20261130/` (not committed).

## Published diagnostic build

- Code: `6003a0a`; running build `20261130072604`.
- Demo deployment: `dpl_E7ZaNPDNtfvgiiF98eDCDpcTq7ga`.
- Artifact: `4de0e203c196f0a622dba6385729c0bb75be79c0c668292704b6cf55690a1e68`.
- All 30 public HTML/worker/JS/CSS files match the tested artifact.
- Local integrated WebKit: the control reports independent 844px viewport and
  61px navigation geometry accurately, build/flow-mode agree, and 359/430/760px
  settings views remain reachable. No page errors or failed requests.
- The same public WebKit check passes with matching measurements. No page errors
  or failed business requests; one canceled analytics script is recorded separately.
- Production remains `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`, unchanged.
