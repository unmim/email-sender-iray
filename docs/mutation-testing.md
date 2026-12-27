# Mutation Testing

ESIray uses [StrykerJS](https://stryker-mutator.io/) with the official Vitest runner for
risk-based mutation testing of critical business logic. It is a dev-only, zero-cost quality check:
no production dependency, hosted service, or repository secret is involved.

The goal is not to mutate the whole codebase. A small set of security-, billing-, and
delivery-critical modules stays under mutation coverage so weak assertions are visible before they
become incidents.

## Tooling

```jsonc
// package.json (devDependencies, exact versions)
"@stryker-mutator/core": "10.2.0",
"@stryker-mutator/vitest-runner": "10.2.0"
```

Both packages are Apache-2.0 and are already covered by the existing pnpm lockfile. Install with
the normal command (`pnpm install --frozen-lockfile` in CI); no extra setup or service is needed.

## Commands

```bash
pnpm run mutation           # targeted set (used by pull-request CI)
pnpm run mutation:expanded  # expanded set (weekly scheduled CI)
```

Reports are written to `reports/mutation/`:

- `reports/mutation/index.html` — interactive HTML report (open locally or download the CI
  artifact).
- `reports/mutation/mutation.json` — machine-readable report.
- Clear-text summary in the terminal, including the mutation score table per file.

`reports/` and `.stryker-tmp/` are gitignored; CI uploads them as artifacts for 14 days.

## Target sets

The shared target definitions live in [`stryker.shared.mjs`](../stryker.shared.mjs).

| Risk area | Module | Targeted | Expanded |
| --- | --- | --- | --- |
| Authentication / organization membership / admin role | `src/lib/services/auth.ts` | yes | yes |
| Organization role helpers | `src/lib/org-role.ts` | yes | yes |
| Organization deletion / ownership | `src/actions/organizations/delete.ts` | yes | yes |
| Scheduled email pause / delete / read authorization | `src/actions/email-schedules/pause.ts`, `delete.ts`, `get.ts` | yes | yes |
| Plan entitlement action | `src/actions/plans/entitlement.ts` | yes | yes |
| API-key verification and scope enforcement | `src/lib/api-keys.ts` | yes | yes |
| Idempotency-key payload matching | `src/lib/api/idempotency.ts` | yes | yes |
| Paddle webhook signature verification | `src/lib/paddle/signature.ts` | yes | yes |
| Global and parameterized rate limits | `src/lib/rate-limit.ts` | yes | yes |
| Provider failover circuit breaker | `src/lib/circuit-breaker.ts` | yes | yes |
| Provider routing and rule matching | `src/lib/routing.ts` | yes | yes |
| Send engine: routing, failover, retry classification, cost, idempotency paths | `src/lib/send-engine.ts` | yes | yes |
| Plan entitlement resolution (billing authorization) | `src/lib/plan-entitlement.ts` | yes | yes |
| Billing retention purge | `src/lib/billing/retention-purge.ts` | yes | yes |
| API-key scope normalization and messages | `src/lib/api-key-scopes.ts` | | yes |
| Remembered dashboard organization selection | `src/lib/current-organization.ts` | | yes |
| One-time scheduled instant validation | `src/lib/scheduled-at.ts` | | yes |
| Outbound webhook URL / SSRF validation | `src/lib/webhooks/validate-endpoint-url.ts` | | yes |

Deliberately excluded: generated code, Drizzle migrations, UI-only React components, test fixtures,
and integration boundaries that would need real D1, provider, Paddle, or email delivery access.
`send-engine.ts` is included in the targeted set and covered by
`tests/unit/lib/send-engine.test.ts` plus `send-engine-provider-down.test.ts`; remaining survivors
there are reviewed individually in the report and below.

## How the run works

- Stryker uses the Vitest unit-test layer only. D1, providers, Paddle, DNS, and email delivery are
  mocked in the dedicated unit tests.
- `vitest.mutation.config.ts` and `vitest.mutation.expanded.config.ts` scope Vitest's `include` to
  the dedicated mutation tests and use the `node` environment. The regular `vitest.config.ts`
  (jsdom, all unit tests) is unchanged.
- `vitest.related: true` is used without Stryker's global `testFiles` option. Stryker passes a
  global test filter when `testFiles` is set, which makes the Vitest runner activate module-level
  (static) mutants at runtime instead of import time and report false survivors. Scoping through
  the mutation Vitest config keeps related-test discovery fast while static mutants are still
  evaluated correctly.
- Coverage analysis is `perTest`, so each non-static mutant runs only the tests that cover it.
  Static mutants reload the environment and run related tests.
- Concurrency is capped at `2`; per-run timeouts are `30s` base with `1.5` factor, and dry-run
  timeout is `10` minutes. These limits are conservative for GitHub-hosted runners.
- No repository secret is configured for the mutation jobs. The tests use the local test values in
  `tests/setup.ts`; no real email is sent, no charge is created, and no Cloudflare or production
  binding is touched.

## Report interpretation

Each mutant receives one of these statuses:

- **Killed** — a test failed when the mutant was active. Good.
- **TimedOut** — the mutant caused a timeout and counts like killed for the score.
- **Survived** — tests still passed with the mutation active. Review these in the HTML report:
  either a real assertion gap, or an equivalent/cosmetic mutation.
- **NoCoverage** — no test executes the mutated code. Usually a test gap or dead defensive code.
- **Ignored** — excluded by configuration or an ignore comment.
- **CompileError / RuntimeError** — tool or test-environment errors; the run exits non-zero.

Mutation score = `(killed + timeout) / (killed + timeout + survived + noCoverage)`.

`thresholds` in the Stryker config use integer percentages: `high` (90) and `low` (75) only colour
the report. `break` is the failing gate for the configured set and is intentionally set per mode
from a measured baseline (see below), not as a global gate on legacy code.

To investigate a survivor:

1. Open `reports/mutation/index.html`, select the file and mutant, and read the diff.
2. Ask whether the mutated behaviour is observable by callers:
   - If yes and untested, add a focused test (for example, an exact boundary or error message).
   - If it is an equivalent mutant (for example `new Date(null)` behaving like a missing
     circuit-open timestamp, or a defensive branch unreachable through the URL parser), leave it
     and explain it rather than changing production code.
3. Never weaken or rewrite existing assertions to make a run green, and never change production
   logic solely to raise the score.

Some survivors are expected and documented as limitations: cosmetic string descriptions exported
for UI copy, defensive branches that cannot be reached through public input validation, and
equivalent comparison/ordering mutants.

Reviewed equivalent or unreachable survivors in the current targeted set:

- **Idempotency payload helpers** (`src/lib/api/idempotency.ts`): removing the falsy `raw` or
  non-array guards still returns the same `[]`/`{}` because `JSON.parse`/the `catch` fallback
  produce the same result; the `.sort` comparator mutants only change the result for duplicate keys,
  which object keys cannot contain.
- **Paddle signature verification** (`src/lib/paddle/signature.ts`): the `extractable` flag is not
  observable because the imported key is only used to sign; an extra loop iteration at `i <= a.length`
  XORs `NaN`, which coerces to `0`; seeding the HMAC list or skipping the empty-list guard still
  makes `.some(...)` return `false`; malformed header parts without `=` are ignored by the same
  parser in either branch.
- **Admin role parsing** (`src/lib/services/auth.ts`): `parseRoles` is only consumed through
  `.includes("admin")`, so `[]` and a seeded placeholder array are equivalent.
- **Bearer scheme parsing** (`src/lib/api-keys.ts`): `split(" ")[0]` is always a string for the
  already-non-empty header, so the optional chain is redundant.
- **Circuit breaker** (`src/lib/circuit-breaker.ts`): `new Date(null)` and `new Date("")` are not in
  the future under the runtime clock, so the early return for a missing timestamp is equivalent.
- **In-memory rate limit** (`src/lib/rate-limit.ts`): the inner `count >= limit` check is only
  reachable when the enclosing condition already established that threshold.
- **Routing** (`src/lib/routing.ts`): the empty-provider early return is followed by the same empty
  result (the chunk loop performs no query); a seeded local health array cannot match an unknown
  provider id; `undefined` and `false` from an unknown match type are both falsy at the call site.
- **Send engine** (`src/lib/send-engine.ts`): the default failure class and the config/rate-limit
  classes behave identically outside the `ambiguous`, `transient`, and `permanent_4xx` checks; the
  `<= providers.length` loop bound is skipped by the existing `if (!provider) continue`; a missing
  previous health status is only compared to `"down"`; `finalProviderId` is set only when the status
  is `"delivered"`; the `pending_reconciliation` summary cannot be called with an empty failure list.
- The two `i--` loop-counter mutants are detected as timeouts (they create infinite loops); they are
  counted as detected by Stryker.

Additional survivors in the expanded set (all previously reviewed/classified as equivalent or engine-equivalent):

- **Webhook URL validation** (`src/lib/webhooks/validate-endpoint-url.ts`): IPv4 octet `> 255` check
  mutants survive because no test exercises an out-of-range octet (e.g., `256.0.0.1`); IPv6 bracket
  logic and `::ffff:` mapped address branches are equivalent for the tested hostnames; DNS resolution
  guards are unreachable under the mocked `resolvePublicAddresses`. The no-coverage mutants are in
  defensive branches not reachable through the current DNS mock.
- **Scheduled instant parsing** (`src/lib/scheduled-at.ts`): the `$` anchor removal in the offset
  regex is equivalent because the parser validates the whole string via `Date.parse` afterwards.
- **API key scopes** (`src/lib/api-key-scopes.ts`): 100% score, no survivors.
- **Current organization** (`src/lib/current-organization.ts`): 100% score, no survivors.
- **Idempotency, Paddle, services/auth, api-keys, circuit-breaker, rate-limit, routing, send-engine**:
  same equivalent survivors as the targeted set.

## Baseline and thresholds

The baseline was measured on 2026-12-23 against this repository with Node 24.22.3 locally, using
`concurrency: 2` and the node-environment mutation configs:

| Mode | Measured score | Killed | Timeout | Survived | No coverage | Mutants | `thresholds.break` | Local runtime |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Targeted | 97.47% | 1152 | 2 | 29 | 1 | 1184 | 90 | ~9m 49s |
| Expanded | 96.44% | 1488 | 2 | 51 | 4 | 1545 | 89 | ~10m 54s |

Scores are `(killed + timeout) / total`; CI runs use Node 22 and may be slower. The `break` values
are set roughly 3.6–3.7 percentage points below each measured baseline. They are regression guards
for the selected critical modules, not arbitrary coverage targets for the rest of the repository:
a change that lowers a score below its gate fails the job, while normal variation in survivor
reviews (equivalent and cosmetic mutants) does not. Raise a gate only when new meaningful tests
improve the measured score; do not raise it by muting or ignoring modules without recording why.
The baseline percentages exclude no mutants; all survivor and no-coverage cases are present in the
report for inspection.

## CI

[`.github/workflows/mutation.yml`](../.github/workflows/mutation.yml) runs:

- **Pull requests to `staging`/`main`** when a target module, unit test, mutation/Vitest config,
  dependency lockfile, or the workflow itself changes: targeted set (`pnpm run mutation`), timeout
  35 minutes.
- **Weekly schedule (Monday 04:17 UTC)**: expanded set (`pnpm run mutation:expanded`), timeout
  60 minutes.
- **Manual dispatch**: choose `targeted` or `expanded`.

The job has read-only permissions, installs with `pnpm install --frozen-lockfile`, runs the
mutation command directly, and uploads `reports/mutation/` as an artifact with `if: always()`. A
non-zero Stryker exit code fails the job: both a missed score threshold and a tool/test error are
reported, never silently ignored. The workflow is separate from the ordinary CI workflow, keeping
normal checks fast.

## Known limitations

- Only the listed modules are mutated; the rest of the application is not mutation-tested.
- Unit tests mock D1, network, provider, and webhook-delivery boundaries. Integration/configuration
  failures outside those mocks are covered by the existing integration, workers, and end-to-end
  suites, not by mutation testing.
- Static (module-level) mutants are included and correctly evaluated, but they require a full
  environment reload and therefore dominate run time; keep the target set focused.
- Equivalent and cosmetic mutants remain in the reports (for example UI description constants or
  unreachable defensive checks). They are reviewed but not suppressed with ignore comments.
- Runtime figures are measured on a local development machine and GitHub-hosted runners; CI
  runners may be slower, so timeouts include headroom.
- Reports are artifacts only and are not committed; compare scores in the job summary/artifact.

## Adding a target

1. Choose an existing, testable module covering one of the prioritized risk areas. Verify it has
   focused unit tests that mock external boundaries and do not need real secrets or services.
2. Add its path to `targetedTargets` and/or `expandedTargets` in `stryker.shared.mjs`; add the
   matching dedicated test file to `targetedTestFiles` / `expandedTestFiles`.
3. If the module needs a DOM, do not add it to the node-only mutation config unless the test stubs
   the DOM itself or the config is adjusted deliberately.
4. Run the relevant mutation command locally, confirm the test suite passes and the dry run is
   clean, and inspect survivors before trusting the score. Add only meaningful assertions.
5. Record the new measured baseline and adjust the justified `break` threshold only if needed.
   Update the workflow path filters if a new target module is added.
