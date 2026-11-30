# Visible update checks and running-build identification

- Date: 2026-11-30
- Scope: demo only. No database, login-storage, service-worker cache policy or production change.
- User clarified that the missing element is the update notice, not page content.

## Findings and limits

The published 0196 artifact was byte-verified and its worker could install. That
does not prove the installed iPhone is running it. Earlier tests with workers
blocked checked page rendering, not an existing installed app's update flow.
Do not attribute the user's report to the 10-minute foreground cooldown alone.

Confirmed gaps: mobile Settings hides its entire update card until the update
event arrives; its footer always says v1.0.0; failed/unavailable checks returned
false like a successful no-update check. Detection relied solely on a library
callback and React could miss an event between render and subscription.

The user's precise physical-device cause is still unknown. It may already be
updated with an unresolved layout problem, or may not have received the release.
This change makes those cases distinguishable; it does not claim that browser
tests prove the physical iPhone's update failure or bottom-gap fix.

## Changes

- Always show a manual update check in mobile Settings, including all view modes.
  Before a successful check, say "Check for a new version", not "latest".
- Failed registration/network checks and installation still pending after the
  bounded wait are distinct failures. Keep a retry; never label those latest.
- Read the registration's real installed waiting worker when registered, after
  native updatefound/statechange, on manual check and foreground return. This
  reconciles a missed library event. Require a distinct, already activated old
  worker too: a first install's transient waiting state is not an update. Library
  callbacks are hints, not proof of an update. Network-check intervals are unchanged.
- Subscribe with useSyncExternalStore so render/subscription races cannot lose
  availability. Duplicate update notifications do not duplicate the prompt.
- Show the build stamp embedded in the loaded HTML, not a value fetched from the
  server (which could misleadingly label an old app as new). Build stamp format is
  UTC YYYYMMDDHHmmss; it identifies this build but is not a semantic app version
  or a cryptographic content hash. Remove the fixed mobile v1.0.0 footer.
- Korean, English and Chinese text included. A missing/dev build stamp is shown
  as unavailable, not an invented version.

## Preserved contracts

No forced update, reload timer, cache clear or logout is introduced. A waiting
update still needs an explicit click before activation. Existing controller-change
handling updates other windows only after that activation. Business reads,
assignment/cancellation guards, bottom-nav CSS and actual worker code are unchanged.
An already-running old app must obtain this release before it gains the new card;
shipping a new client cannot retroactively change the old client's UI.

## Verification

- Full workspace: 320 files / 3,446 tests pass. Build and lint pass; exact integrated
  demo source builds, preserving its extra role/Zone work and environment flags.
- New unit coverage: waiting worker at registration without library callback;
  native install completion; foreground inside cooldown; missing registration;
  failed request; slow installation; first install; always-visible manual card;
  retry after failure; explicit apply only; render/subscription race; EN/ZH text.
- Deliberate mutations caught: mobile hiding (5 failures), ignore waiting worker
  (5), remove native update listener (2), failed check -> false (1), unregistered
  check -> false (1), trust an unconfirmed library event (2), treat a transient
  first-install waiting state as an upgrade (1). Assertions, not setup/build errors.
- Actual old/new app assets, WebKit with real service workers and demo account:
  notice -> explicit update -> retained login -> 14 role-specific navigation
  screens across volunteer/leader/admin. Each Settings screen shows the running
  stamp and its manual check completes. Page errors and failed requests: zero.
  Actual demo API used; business writes blocked and auto-close stubbed. No physical
  iPhone/installed-PWA claim. The test triggers the registration check explicitly;
  it does not prove the old app's automatic check timing on the user's phone.
- Chromium two-deployment/two-window rehearsal: drafts and old lazy assets retained,
  offline probe passes, explicit activation reloads once, login sentinel retained.
- WebKit equivalent: notice, explicit activation, login and slow-screen recovery
  pass. Its separate offline lazy-import probe fails, both before and after this
  change. Retain that limitation; do not claim WebKit offline coverage passed.
  The ordinary online old/new full-app rehearsal passes with no failed requests.

Private evidence: `backups/pwa-visible-update-20261130/`; earlier diagnostic harness
failures included unmocked local analytics and incorrect role-tab expectations,
corrected before the final 14-screen result. No credentials in committed evidence.

## Release and rollback

Deploy only the verified integrated demo artifact. Production stays unchanged.
Rollback is the previous demo artifact; there is no DB rollback. Do not ask users
to delete the installed app or clear login/site storage to diagnose this report.
Next physical check: Settings -> App update -> compare the running build stamp.
An absent update notice by itself is not proof that the installed app is old.

## Fresh-install follow-up during public verification

The first demo candidate (`cacefaa`, build `20261130063522`) showed an update notice
on a fresh WebKit installation. Once settled, its real registration had an active
worker and no waiting worker, but the notice stayed latched. A local fresh-install
rehearsal reproduced this after removing blind library trust as well: the native
first-install transient waiting state also needed the old-active-worker condition.

Added that condition and a mutation-proven regression test. Final local fresh
WebKit installation, actual demo login and manual Settings check: no false update,
no page errors/failed requests; running stamp `20261130064646`. The worker is
activated with no waiting replacement. This is a separately found false-positive
case, not proof of why the user's installed phone failed to show its notice.

## Final published verification

- Code: `cacefaa` + `f524742`; final running stamp `20261130064646`.
- Demo: `dpl_7ujADoAebSubeiHpdVg1niatb6Av`.
- Artifact: `0e9055dbbf231cdbbc1451b704c343f26d437be7417663a02b9740fcaff4d2ce`.
- All 30 public HTML/worker/JS/CSS files match the verified artifact.
- Public WebKit, actual demo admin account in three view modes: all 14 available
  navigation screens render. Every Settings screen keeps the manual check and
  correct running stamp; checks complete with no new update. No page errors or
  failed app/API requests. One `/_vercel/insights/script.js` request was canceled;
  do not describe the entire network trace as failure-free. Worker activated,
  no waiting replacement, no false prompt.
- Chromium/WebKit explicit-update rehearsals were repeated after the final
  first-install guard. Their online checks pass; the separately documented
  WebKit offline-import limitation remains unchanged.
- Production is still `dpl_9ZnCWF1csVZzGARTjmAk5fCKXLEo`.

The user's installed iPhone still needs to report its displayed running stamp.
Do not claim physical-device recovery merely from this public-browser success.
