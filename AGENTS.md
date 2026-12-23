# ESIray — AGENTS.md

> Instructions for AI agents and contributors working on this repository.

## Project overview

**ESIray** is email infrastructure, AI, and automation: one platform with a dashboard for everyone
and an API for developers. It routes email through ten providers with ordered routing rules,
automatic failover, circuit breaking, usage tracking, templates, scheduling, AI-assisted drafting,
and webhook handling.

**Product modules (dashboard):** Send (compose, delivery history, templates, recipient profiles),
AI Studio (AI drafts in Compose + AI settings), Automate (schedules + AI automation runs), API &
Providers (providers, routing, domains, suppressions, keys, webhooks, `/docs`), and Settings.

**Public API boundary:** `/api/v1` exposes immediate send, AI draft generation, and **one-time**
scheduling only. Recurring schedules and AI-assisted automation are dashboard-only; never document
them as public API capabilities. AI drafts are review-only and never send.

**License:** GNU Affero General Public License v3.0 only (`AGPL-3.0-only`). Copyright © 2026
RANAIVOSON Miharintsoa Mikaiah.

### Stack

| Layer     | Technology                                    |
| --------- | --------------------------------------------- |
| Framework | Next.js 16 (App Router)                       |
| Runtime   | Cloudflare Workers (via vinext)               |
| Database  | Cloudflare D1 (SQLite)                        |
| ORM       | Drizzle ORM                                   |
| Auth      | Better Auth                                   |
| Styling   | Tailwind CSS v4                               |
| Testing   | Vitest + Playwright                           |
| Linting   | ESLint 9                                      |
| Language  | TypeScript 5.8+ (strict mode)                 |

## Hard constraints

### Repository and deployment
- Do not commit, push, deploy, or apply remote migrations unless the maintainer explicitly asks.
- Do not weaken tests, coverage thresholds, or security controls.
- Do not rewrite git history.

### Dependencies and licensing
- Use only open-source licences compatible with AGPL-3.0 (MIT, Apache-2.0, BSD, ISC, 0BSD, MPL-2.0,
  etc.), or free-tier services. Do not add paid services, paid APIs, or dependencies with
  incompatible/unknown licences.
- Before adding a dependency, verify its licence and cost model.
- Approved runtime dependencies currently include `better-auth`, `drizzle-orm`, `next`, `react`,
  `react-dom`, `react-server-dom-webpack`, `sanitize-html`, `vinext`, `zod`,
  `@fortawesome/fontawesome-free`, `@scalar/nextjs-api-reference`; `@scalar/openapi-parser` is
  dev-only for OpenAPI validation.

### Secrets
- Never commit secrets, API keys, tokens, or credentials. Never log or expose them.
- Local secrets live only in `.env.local` (gitignored). `.env.local.example` is the tracked
  template. Do not create a root `.env` file.
- Never print secret values in output; report only variable names or masked forms.

## Coding standards

### TypeScript — strict mode
- `tsc --noEmit` must pass with zero errors; maximum strictness (`noUncheckedIndexedAccess`,
  `useUnknownInCatchVariables`, etc.).
- Never use `any`; use `unknown` and narrow. Type function parameters and return values.
- Use `interface` for object shapes and `type` for unions/intersections.
- Use optional chaining (`?.`) and nullish coalescing (`??`) instead of `&&` chains.
- Never use non-null assertions without a comment explaining why.

### Style
- No comments unless they explain something non-obvious; code should be self-documenting.
- Named exports over default exports (except page/layout/route files).
- One module, one responsibility. Keep files under 300 lines and functions under 50 lines where
  practical.
- Prefer `function` declarations for top-level functions; `const` by default, never `var`.
- Use template literals over string concatenation; destructure where it improves readability.

### Naming

| Element | Convention | Example |
| --- | --- | --- |
| Files (code) | `kebab-case.ts` | `send-engine.ts` |
| Files (React) | `PascalCase.tsx` | `EmailProvidersPage.tsx` |
| Variables/functions | `camelCase` | `processMessage` |
| Types/Interfaces | `PascalCase` | `SendParams` |
| Constants | `UPPER_SNAKE_CASE` | `CIRCUIT_OPEN_THRESHOLD` |
| Database tables | `snake_case` | `email_messages` |
| DB columns | `snake_case` | `created_at` |
| API routes | `kebab-case` | `/api/v1/send` |
| Env variables | `UPPER_SNAKE_CASE` | `MASTER_ENCRYPTION_KEY` |

## Architecture

```text
src/
  actions/              Server actions (dashboard UI session auth)
    _lib/               Shared errors, auth, audit helpers
  app/
    (auth)/             Auth pages
    api/v1/             Public REST API
    api/webhooks/       Provider and billing webhook receivers
    dashboard/          Dashboard UI
  components/ui/        Reusable UI primitives
  domain/               Domain errors (ActionError, etc.)
  hooks/                Custom React hooks
  lib/
    db/                 Schema, Drizzle connection, D1 helpers
    providers/          Provider adapters (one file per provider)
    ai/                 AI catalog, adapters, orchestrator, failover, quotas
    attachments/        Image limits, inspection, R2 storage, consent policy
    webhooks/           Signature verification, fan-out, queue consumers
    email/              Transactional email delivery
    scheduling/         One-time schedule creation and serialization
    services/           Internal DB functions (API-key auth)
  shims/, types/        Worker types
workers/jobs.ts         Jobs Worker (queues + cron)
drizzle/                SQL migrations + journal
```

### Server actions vs internal services
- **Server actions** (`src/actions/`): dashboard UI; verify organization membership before any read
  or write, return serialized data, throw `ActionError`/`AuthenticationError` with proper codes.
- **Internal services** (`src/lib/services/` and core libraries): API routes and the send engine;
  auth is already verified through `verifyApiKey()` — do not add dashboard session checks there.

### Database
- Drizzle ORM with SQLite dialect (D1). Schema in `src/lib/db/schema/`, migrations in `drizzle/`.
- Always `.limit(1)` for single-row lookups; use `eq()`, `and()`, `isNull()`.
- D1 has no SQL transactions — use `db.batch()` for atomic multi-statement work.
- Check `drizzle/meta/_journal.json` stays in sync with every migration file.

### Authentication and authorization
- Better Auth manages dashboard sessions; API keys authenticate the public REST API.
- API keys are stored as SHA-256 hashes only; scopes are enforced server-side on every request.
- Dashboard operations are organization-scoped; verify membership on every read/write.
- Validate all input at the boundary; never trust client-side data.

### Encryption
- AES-256-GCM via WebCrypto (`crypto.subtle`) only — never Node's `crypto` module.
- `MASTER_ENCRYPTION_KEY` is a 64-char hex (32-byte) secret. Every encryption uses a fresh random
  12-byte IV; ciphertext, IV, and tag are stored together.
- Provider credentials, webhook signing secrets, AI provider keys, and attachment bytes are
  encrypted at rest.

### Email providers and routing
- Adapter interface: `ProviderAdapter` in `src/lib/providers/types.ts`.
- Registry: `src/lib/providers/index.ts` (`getAdapter`, `hasWebhookReceiver`).
- Routing resolves ordered provider rules (`src/lib/routing.ts`); the circuit breaker opens after 5
  failures for 30 minutes (`src/lib/circuit-breaker.ts`); both are integrated in
  `src/lib/send-engine.ts`.
- Webhook receivers verify each provider's own signature scheme and reject unauthenticated payloads.

### AI layer
- Provider catalog is the single source of truth (`src/lib/ai/catalog.ts`); adapters are registered
  in `src/lib/ai/registry.ts`.
- Every attempt uses the bounded HTTP transport (`src/lib/ai/http.ts`) with timeout/abort.
- Model output is untrusted data: validate drafts before use; drafts never send automatically
  without the explicit AI automation gates.
- Audit metadata never contains prompts, drafts, or keys.

## Testing and quality

### Coverage and quality bar
- Global unit coverage must stay at or above 80% statements/functions/lines and 70% branches.
- Never lower thresholds, add `// ignore`, or add trivial assertions to inflate coverage.
- Tests must be deterministic (no wall-clock races or network), use realistic fixtures and error
  shapes, mock only at system boundaries, and assert real success **and** failure behaviour.
- Layout: `tests/unit/`, `tests/integration/`, `tests/workers/`, `tests/e2e/`, `tests/perf/`.

### Commands

```bash
pnpm run check            # TypeScript
pnpm run lint             # ESLint
pnpm run format:check     # Prettier
pnpm run test:unit        # Unit tests
pnpm run test:coverage    # Coverage gates (80/70/80/80)
pnpm run test:workers     # Workers/D1 tests
pnpm run build            # Production build
pnpm run preflight:ci     # Repository-only release checks
pnpm run openapi:validate # OpenAPI 3.1 validation
pnpm perf                 # Request-profile regression check (after UI/request-surface changes)
pnpm run mutation         # Targeted mutation testing (after critical-logic changes)
pnpm run mutation:expanded # Expanded mutation testing (before changing mutation targets/thresholds)
```

Before reporting a change as done, run the gates relevant to what changed and report real results:
any `src/`, `tests/`, `workers/`, `drizzle/`, `scripts/`, or config change requires `check`,
`lint`, `format:check`, `test:unit`, `test:coverage`, and `build`; a request-surface change
(`src/app/**`, `src/components/**`, `src/actions/**`) also requires `pnpm perf`; D1/Workers changes
also require `test:workers`; documentation-only changes require `format:check`.

## Risk-Based Mutation Testing

This policy applies to every future implementation, bug fix, refactor, security fix, and
architectural change.

### Mandatory assessment for every change
Before completing any code change, the coding agent must:
- Identify the affected modules, functions, invariants, and security boundaries.
- Assess whether the affected logic is critical or could produce significant user-facing,
  security, financial, data-integrity, or reliability failures.
- Consider indirect dependencies and shared helpers, not just the files directly edited.
- Check whether existing tests actually protect the expected behavior.
- Record any relevant testing gap and address it when practical.

Do not classify a module as low-risk merely because it is small, old, unfamiliar, or not listed as
critical. Promote any module to high-risk when inspection reveals important invariants or failure
consequences.

### Critical logic that requires mutation testing
When introduced, modified, or repaired, the following logic requires meaningful behavioral tests and
mutation testing against the relevant production code:
1. Authentication, authorization, session handling, account linking, and API-key scopes.
2. Organization and tenant isolation, resource ownership, and access-control decisions.
3. Secret storage, encryption/decryption, credential redaction, and sensitive-data handling.
4. Email sending, provider routing, failover, retry classification, circuit breakers, and
   duplicate-send prevention.
5. Idempotency, concurrency control, atomic claims, and job-processing guarantees.
6. Scheduling, time-zone calculations, recurring jobs, and delivery eligibility.
7. Webhook signature verification, replay protection where implemented, suppression lists, and
   event processing.
8. Billing, subscription state, plan enforcement, usage accounting, quotas, and rate limiting.
9. AI provider routing, AI quotas, kill switches, consent and policy enforcement, and safeguards
   preventing drafts from being sent without the required approval.
10. Input validation, output sanitization, attachment inspection, and other security-sensitive
    processing.
11. Database queries or shared helpers that enforce tenant boundaries or business invariants.
12. Any other module whose failure could cause a serious security incident, data loss, duplicate
    delivery, unauthorized action, incorrect billing, or widespread service disruption.

This list is a minimum, not an exhaustive whitelist. If mutation testing cannot reasonably be
executed, explicitly explain why, identify the unverified risk, and create a concrete follow-up
when appropriate. Never claim mutation testing passed if it was not run.

### Protecting non-critical and newly risky modules
For every other changed module:
- Add or update ordinary unit or integration tests when behavior changes.
- Evaluate whether a surviving mutation would reveal a meaningful missing test.
- Introduce mutation testing when the module contains non-trivial business logic, complex
  conditionals, data transformations, state transitions, parsing, validation, or previously
  discovered regressions.
- When fixing a bug, add a regression test that fails under the original buggy behavior; use
  mutation testing where appropriate to assess whether that test is strong enough.
- Promote the module to high-risk status whenever code inspection reveals important invariants or
  failure consequences.

### Mutation-testing quality
Mutation tests must verify observable behavior and business invariants, not implementation details
alone. Where practical, verify that tests detect mutations such as:
- Reversed Boolean conditions or removed authorization checks.
- Removed validation or boundary checks.
- Incorrect comparison operators or threshold values.
- Altered retry, failover, quota, or state-transition decisions.
- Missing error handling or incorrect return values.
- Incorrect handling of null, empty, malformed, or boundary inputs.

Use the mutations supported by the installed tool and framework. Do not manually introduce
artificial production-code changes to claim mutation testing was performed. Review surviving
mutants individually and distinguish meaningful test gaps from equivalent mutants, unreachable
code, irrelevant changes, and tool limitations. Never weaken assertions, remove security checks, or
modify correct production behavior merely to improve a mutation score.

### Tooling and execution
- Reuse pnpm and Vitest. StrykerJS (`@stryker-mutator/core@10.2.0` and
  `@stryker-mutator/vitest-runner@10.2.0`) is installed and configured; run `pnpm run mutation`
  for the targeted critical-module set and `pnpm run mutation:expanded` for the broader set.
  Targets, measured baselines, thresholds, report interpretation, and target-addition steps are
  documented in [`docs/mutation-testing.md`](docs/mutation-testing.md).
- Do not install another mutation-testing framework without a documented need, or add unnecessary
  runtime dependencies to the production application. Mutation tooling remains dev-only,
  open-source, and zero-cost.
- Keep targeted mutation tests separate from the fast unit-test workflow. Run mutation tests on
  affected critical modules during development and in the dedicated CI job; use the scheduled or
  on-demand expanded mode for broader coverage. Do not run an expensive full-repository campaign
  for every small change.
- Mutation-tool errors, test errors, timeouts, and missed thresholds must fail the run; never
  suppress them with `continue-on-error`, swallowed exit codes, or silent skips. A skipped run is
  not a passing run.
- Do not introduce arbitrary global mutation-score thresholds. Establish and record a measured
  baseline and justify any threshold before adding it; current per-mode thresholds and their
  rationale live in `docs/mutation-testing.md`.
- Mutation tests must use deterministic mocks/fixtures and must never use real credentials, send
  real email, charge customers, or touch production data.
- When promoting a new module to high risk, add its production path and dedicated test file to
  `stryker.shared.mjs`, update CI path filters when needed, and record the measured baseline in
  `docs/mutation-testing.md`.

### Completion checklist for AI-assisted coding
Before declaring a task complete, report:
1. Which modules and risk categories were affected.
2. Which tests were added or changed.
3. Whether mutation testing was required and why.
4. Which mutation-testing command was executed, if applicable.
5. Whether meaningful mutations were detected or survived.
6. Remaining testing gaps, environmental limitations, or deferred work.

Do not claim that a module is secure merely because its tests pass or its mutation score is high.

## Documentation

- Keep `public/openapi.yaml` in sync with the public REST API and run `pnpm run openapi:validate`.
- Keep `README.md` and the public docs (`SECURITY.md`, `CONTRIBUTING.md`, `TRADEMARKS.md`) accurate.
- `PERFORMANCE.md` documents the request-profile regression system and baseline workflow.
- `PROMPT.md` is used as the post-audit report file for GitHub Security & Quality Hardening tasks. See it for the complete findings, remediation evidence, and release-readiness verdict.

## Security checklist

- Never log or expose API keys, credentials, or secrets.
- Never store raw API keys — hash with SHA-256 or encrypt with AES-256-GCM.
- Verify organization membership on dashboard operations; verify API keys and scopes on API routes.
- Validate input at every boundary and surface failures with the correct error code/status.

## Common pitfalls

1. D1 does not support SQL transactions — use `db.batch()`.
2. Use WebCrypto only (available in Workers and Node 18+).
3. In Workers code, read environment bindings through `cloudflare:workers`.
4. Server actions and client components need `"use server"` / `"use client"` at the top of the file.
5. SQLite stores booleans as 0/1 and dates as ISO strings; JSON columns are text (parse on read).
6. Do not wrap a native Cloudflare D1 binding in a `Proxy` — native methods use private fields and
   must be bound to the real instance (see `src/lib/db/d1-client.ts`).
