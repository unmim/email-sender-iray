# ESIray Performance Regression System

> A small, automated request-regression detector for ESIray. It measures
> frontend network traffic and lightweight browser performance metrics,
> compares them against a committed known-good baseline, and fails when a
> change silently increases request volume or error rates.
>
> It is **not** an observability platform: no OpenTelemetry, no tracing, no
> server-side instrumentation. Browser-side measurement only.

## Commands

```bash
pnpm perf                    # build + managed prod-mode server + run scenarios + compare + report
pnpm perf:update-baseline    # same run, then record the measured summaries as the new baseline
```

Options:

| Flag | Effect |
| ---- | ------ |
| `--scenario=A,B` (or `all`) | Run only the given scenarios (default: all from `perf.config.json`) |
| `--url=http://…` | Measure an already-running server (skips build + server management) |
| `--no-build` | Reuse the existing `dist/` build in managed mode |
| `--strict` | Warnings also exit 1 (default: only failures exit 1) |
| `--require-baseline` | Exit 2 if a selected scenario has no baseline |
| `--json` | Print the machine-readable run summary instead of the text report |
| `--help` | Show usage |

Exit codes: `0` pass · `1` regression detected · `2` configuration/infrastructure error.

Environment overrides: `PERF_PORT` (default `3311`), `PERF_BASE_URL` (same as `--url`),
`PERF_START_TIMEOUT_MS` (server startup deadline).

## Before/after verification workflow (mandatory after changes)

Every code change is verified as a **before → after diff**:

1. **Before** = the committed `performance/baseline/*.json` files (the last known-good
   measurement — do not edit them by hand).
2. **After** = your current working tree, built in prod mode by the runner.
3. **The diff** = the run report: new request keys, per-key count changes (baseline →
   current), new duplicate keys, unexpected 4xx, any 5xx, and duration deltas.

Run it after any change that can affect frontend requests
(`src/app/**`, `src/components/**`, `src/actions/**`) and before committing:

```bash
pnpm perf   # must exit 0; read the report, confirm each delta is intentional
```

- **Exit 0 with warnings**: allowed to commit, but only after you have read every
  warning and confirmed it traces to an intentional change. Warnings are the review
  mechanism — they exist so single-request regressions on these small pages are seen.
- **Exit 1 (failure: 5xx, request surge, 3+ unexpected 4xx/failed requests)**: do not
  commit. Fix the code, re-run, and confirm exit 0.
- **Re-baseline** (`pnpm perf:update-baseline`, committed alongside the code change)
  only when the measured change is deliberately accepted as the new known-good
  behavior. Never re-baseline to silence a red run you do not understand.
- The run writes machine-readable output to `performance/results/` (gitignored) — the
  report on stdout is what you review; only `performance/baseline/*.json` is tracked.

To compare a feature branch against `main` explicitly: check out `main`, run
`pnpm perf:update-baseline`, commit the baseline, switch back to the branch, and run
`pnpm perf` — the report is then exactly that branch's before/after diff.

## Architecture

```text
pnpm perf
  ├─ build (pnpm build, skippable with --no-build)
  ├─ apply local D1 migrations against the dist config
  ├─ spawn wrangler dev (child process, isolated port 3311)
  │    ├─ readiness poll with timeout → fail fast + kill tree on failure
  │    └─ guaranteed cleanup (taskkill /T /F on Windows; verified exit)
  ├─ run scenarios A–F sequentially in headless chromium
  │    └─ capture: method, path, query names, status, timing (NO headers/bodies)
  ├─ summarize → metrics + per-URL-key request map
  ├─ compare against performance/baseline/*.json
  └─ report (text + JSON) → performance/results/ (gitignored)
```

Code: `performance/run.ts` (CLI) + `performance/lib/*.ts` (pure modules, unit-tested in
`tests/unit/perf/`). The legacy manual harness `tests/perf/audit.mjs` is kept untouched
for reference; the new system supersedes it.

## Scenarios

| Key | Name | Flow | Notes |
| --- | ---- | ---- | ----- |
| A | `A-landing` | load `/` | — |
| B | `B-public-navigation` | `/` → Pricing → Contact → Docs via header nav | Issues ~16 external CDN requests (Scalar) — excluded from regression rules |
| C | `C-authentication` | failed login (expected 401) → signup → dashboard → logout → login | Synthetic throwaway user, local D1 only |
| D | `D-authenticated-navigation` | signup → Email Messages → `/pricing` while authed → `/dashboard/usage` | Contains the known duplicate-`dashboard?_rsc` redirect chain (see Historical audit) |
| E | `E-compose-load` | signup → compose page | — |
| F | `F-providers-page` | admin login → providers → sending-domains | Needs `ADMIN_EMAIL`/`ADMIN_PASSWORD` (process env or `.env.local`); auto-skips with a notice when absent. The perf DB is seeded by a runner-side HTTP bootstrap when the app seed is unavailable in the isolated state |

All scenarios use a fixed 1280×720 headless viewport, `networkidle` + 3 s settle, and sequential
execution. Signup users use `perf-<scenario>-<timestamp>@perf-test.local` addresses that never
leave the local test database.

## Metrics collected (per scenario)

Primary regression signals (worker-invoking requests — `document`, `rsc`, `action`, `auth-api`,
`api`, same-origin `fetch`; these consume Cloudflare Worker invocations in production):

- total and per-category request counts, plus a per-URL-key map
  (e.g. `"GET /api/auth/get-session": 3` — query *values* are never stored, only names)
- duplicate keys (same method + URL fired more than once — reported as *potential*
  duplicates; the baseline records the known ones, the report flags the new ones)
- failed requests (network errors; `net::ERR_ABORTED` prefetch cancellations excluded),
  4xx (with per-scenario allowances — C intentionally produces one 401), 5xx
- per-request-key server response durations (Playwright `request.timing()` median)

Informational only (never failure-level): scenario wall duration, DOMContentLoaded, load
event, first contentful paint, best-effort transfer bytes (`content-length` sum — unreliable
for chunked responses in Playwright 1.62, excluded from all rules).

Security: request **headers are never stored** (no cookies, no authorization tokens), request
bodies are never stored (login passwords transit through POST bodies the runner ignores), and
`.env.local` values are never printed or written to results. The managed server binds
`127.0.0.1` only.

## Baselines

Known-good summaries live in `performance/baseline/<scenario>.json` and are **committed**.
Update them intentionally when a change is known-good:

```bash
pnpm perf:update-baseline
```

The runner never overwrites baselines on its own. A missing baseline yields an
`UNBASELINED` notice (still exit 0); `--require-baseline` turns that into exit 2
(used by CI so baselines are never silently absent).

## Regression rules (`performance/perf.config.json`)

| Rule | Default | Level |
| ---- | ------- | ----- |
| `workerRequests` increase | ≥ +2 requests or ≥ +20% | warning |
| `workerRequests` increase | ≥ +5 requests or ≥ +50% | **failure** |
| new request key / per-key increase | any | warning (shows baseline → current counts) |
| new duplicate key not in baseline | any | warning |
| 5xx responses | > 0 | **failure** |
| unexpected 4xx (beyond scenario allowance) | > 0 | warning; ≥ 3 → **failure** |
| network-level failed requests | > 0 | warning; ≥ 3 → **failure** |
| scenario duration increase | > +30% and > +1000 ms | warning only |

Percentage-only thresholds would hide single-request regressions on these small
pages (6–22 worker requests), so absolute floors do the real work. Duration is
inherently noisy and can never fail a run. Decreases are informational notes.

## CI

`.github/workflows/perf.yml` runs the suite on GitHub Actions against a throwaway
local database: no staging or production Worker, database, or secret is involved.

| Trigger | What it runs | Credentials | Baselines |
| ------- | ------------ | ----------- | --------- |
| `pull_request` to `staging`/`main` (paths: `src/app/**`, `src/components/**`, `src/actions/**`, `src/lib/**`, `performance/**`, `drizzle/**`, `wrangler.jsonc`, `wrangler.jobs.jsonc`, `tsconfig.json`, `package.json`, `pnpm-lock.yaml`) | the **bounded** request-profile audit — `pnpm perf --require-baseline --scenario=A,B,C,D,E` | **none** — dummy values in a throwaway `.env.local`, so a pull request (including a fork) never sees a secret | compared against the committed files, **never rewritten** |
| `workflow_dispatch` | the same bounded audit, on demand | **none** | compared, **never rewritten** |

Concurrency is per workflow and ref with `cancel-in-progress: true`, so a pushed fix
cancels the superseded run instead of queueing a second expensive one.

**Where it runs.** `pnpm perf` builds the app, applies the migrations to a local D1
database, starts `wrangler dev` on `127.0.0.1:3311`, and drives it with Playwright.
Everything measured is local; `--url`/`PERF_BASE_URL` is the only way to point the
runner at a deployed environment, and CI never uses it.

**The perf-only dev config.** The build output (`dist/server/wrangler.json`) declares
the remote-only `ai` binding, so `wrangler dev` opens a remote proxy session — and in a
non-interactive runner that demands `CLOUDFLARE_API_TOKEN`, which would kill the job
before it measured anything. `performance/lib/dev-config.ts` therefore writes
`dist/server/wrangler.perf.json` from the build output with the remote-only bindings
(`ai`, `send_email`) and the build's `configPath`/`userConfigPath` pointers removed, and
the managed server starts from that file; local migrations keep using the original
config. This cannot change a measurement: `env.AI` is read in exactly one place
(`src/lib/ai/builtin-cloudflare.ts`, guarded by `if (!env.AI)`) and no scenario
generates an AI draft. It also means the job needs no Cloudflare credential at all.

**Reading the verdict.** The report is written to the step summary and
`performance/results/` is uploaded as an artifact (7 days). Exit code `1` is a measured
regression, `2` is a configuration/infrastructure failure (including a missing
baseline); both fail the job and the summary names which one happened. Warnings stay
warnings — the summary and the artifact are where they get reviewed.

**Why it stops at five scenarios.** A, B, C, D and E need **no credential**: each one
signs up its own throwaway account, exactly like the authentication scenario does. Only
**F** reads the admin pages (`/dashboard/email-providers`, `/dashboard/sending-domains`),
whose request profile depends on the owner's own provider and domain rows — a throwaway
admin would report data drift, not a regression. F therefore stays owner-local:

```bash
pnpm perf --require-baseline --scenario=F
```

**Re-recording a baseline stays owner-local.** A CI run cannot commit, so writing a
baseline there would silently skip the comparison the job exists to perform:

```bash
pnpm perf:update-baseline
```

Why the pull-request job needs no secrets: the audit measures a **local**
database (Miniflare's D1) that a fresh CI runner starts empty, and the
scenarios it runs sign up their own throwaway accounts. The dummy
`MASTER_ENCRYPTION_KEY` matches the one the workers test suite already uses.

Two properties keep the gate honest:

- **It never rewrites a baseline.** The comparison reads the committed files in
  `performance/baseline/`; only the owner's local `pnpm perf:update-baseline`
  writes them.
- **It compares the request count, not the clock.** Only the worker-request count
  and the health counters can fail a run; the duration is warning-only, and the
  external/asset request counts are informational — a runner with a different
  network does not change the verdict.

**One client address per measured scenario.** ESIray's sign-up guard allows 5
sign-ups per client IP per 10 minutes, and a local server sends no client-IP
header — so without care every measured sign-up would land in one shared
`unknown` bucket and a second run inside the same window would be blocked with a
`429` for the wrong reason. The runner therefore gives each scenario its own
address from the RFC 1918 range (`performance/lib/client-ip.ts`), seeded from the
clock so a later run does not re-use an earlier run's bucket. The Playwright
suite does the same (`tests/e2e/fixtures.ts`). This changes the **harness**, not
the product: the sign-up limit itself stays exactly as shipped.

## Limitations

- **No true server-side CPU/DB-query metrics** (v1). Backend behavior is measured
  from the browser side (per-request response durations, status codes). Deeper
  instrumentation later if ESIray grows — no OpenTelemetry in this version.
- Timing metrics are noisy — warning-only by design.
- Transfer bytes under-report for chunked responses.
- Scenario B depends on external Scalar CDNs (network-dependent, informational only).
- v1 targets a **local** prod-mode server. Pointing `--url` at staging works only in
  controlled environments; production testing is not automated.

## Troubleshooting

| Symptom | Cause / fix |
| ------- | ----------- |
| `Port 3311 … is already in use` | Another server holds the port — stop it or set `PERF_PORT` |
| `server did not become ready …` | Check `performance/results/server.log`; verify env via the `.dev.vars` files |
| `Failed to start the remote proxy session … CLOUDFLARE_API_TOKEN` | The dev config still declares a remote-only binding (`ai`); the managed server must start from `dist/server/wrangler.perf.json` (see **The perf-only dev config**) |
| `Playwright chromium is not installed` | `npx playwright install chromium` |
| Scenario F skipped | `ADMIN_EMAIL`/`ADMIN_PASSWORD` missing from env and `.env.local` |
| Orphaned `workerd` after Ctrl+C | `taskkill /IM workerd.exe /F` (the runner tree-kills on exit; this is the manual fallback) |
| `baseline … is invalid` (schema version) | Re-record with `pnpm perf:update-baseline` after runner upgrades |

## Historical audit (October 2026)

A manual audit (prod build + `wrangler dev` + Playwright capture, 2026-10-05) established
the measurement method this system automates. Worker-bound requests — `document` + `rsc` +
server `action` + `auth-api`/`api` — are what consume Worker invocations; `/_next/*` assets
are served by the Static Assets layer (free) and external CDNs never touch the Worker.
Pre-fix measured worker cost: A 6 · B 11 · C ~20 · D ~21 · E ~12.

Findings (kept for context):

- **Fixed**: every dashboard-home view fired 6 speculative RSC prefetches from the
  Quick-Start/beta-banner links — `prefetch={false}` added to those links
  (`src/app/dashboard/page.tsx`), matching the Sidebar convention.
- **Open**: `/docs` prefetch never converts (route handler, not an RSC page — 1 wasted
  render per public page view); authed-user prefetch redirect chains produce the known
  duplicate `dashboard?_rsc` (framework-level, recorded in the D baseline); per-page
  `listOrganizations` + page-data action pairs are dependency-ordered and by design.
- **Verified healthy**: exactly one `get-session` per dashboard mount, one POST per
  auth attempt, no duplicate server actions, no polling loops, compose preview is
  fully client-side.
- Headroom: 6–22 Worker requests per interaction against the 100,000/day free budget.

## Scenario-F baseline correction (2026-10-27)

The committed F baseline was **recorded 2026-10-07T14:15:33Z against a mid-MVP dev
snapshot** (the `feat: complete MVP` commit landed 2026-10-08, one day after the
recording) and therefore never included the by-design mount-time server-action data
fetches. Evidence chain:

- Deterministic A/B: `pnpm perf --scenario=F` at HEAD *and* on a detached checkout of
  the MVP commit `1e22c95` both measure **18 worker requests, key-for-key identical**
  (three identical runs); the old baseline said 13.
- Static audit (`git show 1e22c95:src/app/dashboard/...`) confirms all three F pages
  already had the exact current mount-time action-call graph at the MVP commit — no
  client-side call sites were added or removed since (`listOrganizations` /
  `getOrgDashboardStats` on dashboard home; `listOrganizations` + `listProviderCatalog`
  + `getEmailProvider` on the providers page; `listOrganizations` +
  `listProviderCatalog` + `getSendingDomain` + `getDomainProviderVerification` on
  sending-domains). The measured per-key delta vs the stale baseline:
  `POST /dashboard` 0→2, `POST /dashboard/email-providers` 2→3,
  `POST /dashboard/sending-domains` 2→4.

Repair: targeted `node performance/run.ts --scenario=F --update-baseline` (no behavior
change, no threshold weakened). Post-repair confirmation run **passes 18 → 18
(exit 0)**. Scenarios A–E baselines are untouched and were unaffected. The earlier "pre-existing regression" note is resolved by the same root cause.

## Baseline re-record (2026-11-26) — the provisioned-account request profile

The A–E baselines were recorded **2026-10-07** and the F baseline **2026-10-27**, i.e.
**before** PJ.9 (`src/lib/organization-provisioning.ts`, commit `4981107`, 2026-11-24)
made a fresh signup auto-provision a personal organization. Every perf scenario signs up
a throwaway user, so the committed baseline measured the **empty-state** account, while
every real ESIray account is provisioned. The gate was therefore red on a stale baseline,
not on a regression.

Evidence chain:

- **Root cause, in code:** `src/app/dashboard/email-messages/compose/page.tsx` renders
  `ComposeForm` only when `listOrganizations()` returns at least one organization; without
  one it renders the "No organizations yet" alert and the compose form's mount-time data
  loads never fire. `ComposeForm` loads providers, sending domains, templates and schedule
  limits in parallel (`Promise.all`), plus the AI/recipient-profile panels. That is the
  whole difference between the old E baseline (9 worker requests) and the current profile
  (17) — the dashboard doing its documented job for a real account.
- **Isolation experiment (decisive):** the same six scenarios were measured on a detached
  worktree at `4981107` — the commit **before** the phase-PK work (Paddle ordering,
  provider-event dedupe, webhook claim/resume). It measures **exactly** the same worker
  request counts as the current tree: **A 6 · B 11 · C 20 · D 28 · E 17 · F 20**. The
  phase-PK work therefore contributes **zero** request delta; the drift is entirely
  pre-existing baseline staleness.
- **Health:** 0 failed requests, 0 5xx and 0 scenario errors in every scenario (the single
  4xx in C is the intentional failed-login 401). No duration regression: E 11 632 → 11 739 ms,
  D 18 316 → 18 394 ms, F 15 168 → 15 205 ms — all inside the ±30 % / ±1000 ms warning band.
- **Classification:** expected (a provisioned account loads the data the pages exist to
  show) · redundant: none (the reported "duplicate" keys are distinct server actions that
  share the page URL, which the runner keys by URL) · real regression: none · stale
  baseline: **yes — this was the cause**.

Repair: `pnpm perf:update-baseline` (no behaviour change, no threshold weakened, no
assertion touched). Post-repair confirmation run: **all six scenarios PASS, exit 0, zero
findings**. The recorded profile is the provisioned-account profile — the one every real
account has.
