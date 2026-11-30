# First-connection recovery production release

- Date: 2026-11-30
- Status: production enabled after explicit user authorization.
- Includes 0205 first PostgreSQL readiness recovery and 0207 restaurant/personal
  informal assignment repair, including the pending-read and lifecycle guards.
- Code: `f35a152` and `f783bd8`; demo evidence: `4ed40cb`, `d7d852e`.

## Release scope

Start from the recorded, hash-verified live production source, not the entire
demo checkout or the independently dirty main workspace. Apply only the seven
approved `src` file changes between `feb6da5` and `d7d852e`. Compare the complete
source inventory before/after to reject unrelated changes. The new helper is
included; existing production role-preview integration is preserved.

The only remote environment change is
`VITE_CALENDAR_INITIAL_RECOVERY_ENABLED=true`. All other environment entries
match the pre-release snapshot. Existing recipient, calendar scope/reuse,
territory realtime, scoped history and shared-read freshness/failure guards
were verified enabled. `VITE_MOBILE_TAB_LAYOUT_ENABLED=false` remains unchanged.
No DB migration, assignment write, permission change, or layout edit is included.

The CLI exports four existing public integration values as empty (Supabase URL
and public key, Naver client ID, VAPID public key). Keep their validated live
build-profile values, not those empty exports. Verify the remote environment
inventory against the preceding release and every other exported VITE setting.
The production bundle contains the production integration values and no demo
Supabase host. No secrets are committed.

## Verification and deployment

- Production candidate full suite: 3,522 tests / 322 files passed.
- Changed-file lint, TypeScript and Vite build passed. Existing large-chunk and
  inlineDynamicImports warnings remain; this is not a new build regression.
- Build with the production profile and the one new flag, archive source and
  prebuilt files, then stage without changing the production domain.
- All 25 staged HTML/worker/manifest/JS/CSS files match local hashes before
  promotion. After promotion all 25 public files also match.
- Chromium desktop (1440x844) and WebKit mobile (390x844) load Home, Calendar,
  My Service, Zone, Map, Assignment and Settings URLs. Each correctly shows
  production login when unauthenticated, without horizontal overflow, page
  errors, asset failures, or Supabase writes.
- This production smoke is **not authenticated workflow verification**. No real
  person's assignment, application, cancellation or visit is modified. Actual
  slow-network multi-client assignment verification remains the demo evidence
  in 0205/0207; no physical iPhone test is claimed.
- Demo remains `dpl_7j9byvacUb41HYRXzsVtYHPqr6m6`; automatic Git deployments remain
  disabled for both projects.

| Item | Value |
| --- | --- |
| Previous production | `dpl_2bjBJedjN6ee4kawo5r7wgCq9Jyn` |
| New production | `dpl_Gr5uq621Bw3BHj4yHvByCw3mU6ut` |
| Build | `20261130131354` |
| Artifact | `ef0b4705229ee0d8c49a52e19c5d1816b753124bd9c42a6c955a81531230614b` |

Private evidence: `backups/calendar-ready-production-20261130/` includes old/new
project settings, original profile, approved patch, source inventory, archive,
staging/public hashes, screenshots and smoke results. This is a static app
release backup, not a new DB backup; no DB mutation was performed.

## Cost and rollback

This is a correctness repair, not a request-reduction release. Compared with
the previous production version it adds one reconciliation after first actual
PostgreSQL readiness, with multiple API calls. The two-request increment in
0207 is relative to the earlier **demo** first-connection implementation, not
to the previous production version. Ordinary tab changes do not themselves
recreate that subscription; cached navigation remains separate.

Existing installed apps receive the update through the normal user-confirmed
"Update now" flow. Do not force reload while someone is entering a record.

For a regression, promote the recorded previous production deployment, or
rebuild with `VITE_CALENDAR_INITIAL_RECOVERY_ENABLED=false`. The latter restores
the known first-connect missed-change gap, so it is a temporary fallback.
Stored records do not need rollback. Keep unrelated flags and footer layout
unchanged. Compare errors and request volume on the next service day before
adding further optimizations.
