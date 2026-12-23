# ESIray

**Email infrastructure, AI, and automation — one platform with a dashboard and an API.**

Sending transactional email usually means integrating one provider, and then discovering that
failover, bounces, suppression lists, scheduling, usage limits, and deliverability checks are all
missing. ESIray is a self-hostable email delivery orchestration platform: connect the providers you
already use, route messages through ordered rules with automatic failover and a circuit breaker,
compose and schedule from a dashboard, and send programmatically through a documented REST API.

- **Hosted beta:** [esiray-staging.unmim.workers.dev](https://esiray-staging.unmim.workers.dev/) — a staging deployment operated by the copyright holder.
- **Source code:** [github.com/unmim/email-sender-iray](https://github.com/unmim/email-sender-iray).
- **License:** [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only).
- **Status:** beta. Expect rough edges; issues are welcome (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Features

- **Multi-provider routing and failover** — Resend, Brevo, SMTP2GO, Amazon SES, Postmark, Mailgun,
  SendGrid, Mailjet, SparkPost, and Mandrill. Ordered routing rules (all / domain / tag match),
  automatic failover, and a circuit breaker (degraded after 3 failures, open after 5 for 30 minutes).
- **Dashboard Compose** — send through the same engine, validation, and billing path as the API,
  with provider override, registered-domain sender, template picker, and live preview.
- **Templates** — organization-scoped templates with a system default; HTML is sanitized at rest.
- **One-time and recurring schedules** — managed in the dashboard with per-schedule time zones and
  plan limits; due messages are claimed atomically so an occurrence is sent at most once.
- **AI-assisted drafts** — built-in Cloudflare Workers AI or bring-your-own-key Google Gemini,
  OpenAI, or Anthropic Claude models. Drafts are review-only and never send themselves; per-org
  quotas and modes (`disabled` / `ask` / `allow`).
- **AI-assisted recurring automation** — a dashboard-only capability where a schedule drafts each
  occurrence from an approved recipient profile. Manual approval is the default; automatic delivery
  requires explicit opt-in from both the organization and the schedule, and every occurrence
  re-runs the plan, quota, suppression, from-domain, and credential gates.
- **Recipient profiles with images** — attach PNG/JPEG/WebP images to a recipient profile; bytes are
  encrypted at rest in private object storage (when provisioned), each file records which AI
  providers may receive it, and images are validated from their own bytes and treated as untrusted
  data. The capability is off with an explicit message wherever the storage binding is absent.
- **Webhook receivers and outbound webhooks** — live inbound receivers for all ten providers using
  each provider's signature scheme (bounce/complaint suppression, delivery tracking, event log);
  outbound webhooks signed with per-endpoint secrets.
- **Sending-domain DNS verification** — loads expected DNS records from provider APIs where
  available, resolves them over DNS-over-HTTPS, and reports matched / wrong value / not published
  (advisory only; the send path does not depend on it).
- **Usage, plans, and billing** — monthly per-organization usage tracking, hard monthly email
  limits with no overage fees, and self-serve subscriptions through Paddle. The monthly plan price
  is the only charge.
- **API keys with scopes** — keys are stored as SHA-256 hashes only and carry explicit scopes
  (`send`, `ai:draft`, `schedules:read`, `schedules:write`).
- **Organizations, audit logs, and auth** — automatic personal organization, organization selector,
  scoped audit trail, email/password sign-in, optional Google sign-in with deliberate account
  linking, and password recovery.
- **API reference** — interactive Scalar UI at `/docs`, backed by the OpenAPI 3.1 contract in
  [`public/openapi.yaml`](public/openapi.yaml).

### Public API boundary

`/api/v1` exposes **immediate send**, **AI draft generation** (draft only — never sends), and
**one-time scheduling**. Recurring schedules and AI-assisted automation are dashboard-only
capabilities. All `/api/v1` endpoints use `Authorization: Bearer <api_key>`, scoped keys, and a
per-key rate limit.

## Tech stack

| Layer     | Technology                                                                         |
| --------- | ---------------------------------------------------------------------------------- |
| Framework | [Next.js 16](https://nextjs.org) (App Router)                                       |
| Runtime   | [Cloudflare Workers](https://workers.cloudflare.com) (via [vinext](https://github.com/cloudflare/vinext)) |
| Database  | [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite)                     |
| ORM       | [Drizzle ORM](https://orm.drizzle.team)                                             |
| Auth      | [Better Auth](https://www.better-auth.com)                                          |
| Styling   | [Tailwind CSS v4](https://tailwindcss.com)                                          |
| Testing   | [Vitest](https://vitest.dev) + [Playwright](https://playwright.dev)                 |
| API Docs  | [Scalar](https://scalar.com) (OpenAPI 3.1)                                          |
| Language  | TypeScript 5.8+ (strict mode)                                                       |

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org) 20.9+ (Node 22 is used in CI)
- [pnpm](https://pnpm.io)
- A [Cloudflare](https://dash.cloudflare.com) account (free tier) for local Workers/D1 emulation

### Installation

```bash
git clone https://github.com/unmim/email-sender-iray.git
cd email-sender-iray
pnpm install
cp .env.local.example .env.local
```

Fill `.env.local` with local-only values. Secrets live only in `.env.local` (gitignored); there is
no root `.env` file, and `.env.local.example` is the authoritative variable template.

```bash
openssl rand -hex 32      # BETTER_AUTH_SECRET (64 hex characters = 32 bytes)
openssl rand -hex 32      # MASTER_ENCRYPTION_KEY (64 hex characters = 32 bytes)
```

Apply the local D1 migrations, then start the dev server:

```bash
npx wrangler d1 migrations apply esiray-db-dev --local
pnpm dev
```

The app runs at `http://localhost:3000`; the API reference is at `http://localhost:3000/docs`.

### Environment variables

| Variable                  | Required | Purpose                                                                                   |
| ------------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`     | yes      | Public origin of the app (`http://localhost:3000` locally)                                 |
| `BETTER_AUTH_SECRET`      | yes      | Session encryption secret — 64 hex characters, unique per environment      |
| `BETTER_AUTH_URL`         | yes      | Auth callback base URL (usually the same as `NEXT_PUBLIC_APP_URL`)                         |
| `ADMIN_EMAIL`             | local    | Bootstrap admin email (used only with `ALLOW_SEED=true`; not `admin@example.com` when deployed) |
| `ADMIN_PASSWORD`          | local    | Bootstrap admin password — 16+ chars, unique, never a default or the email local part        |
| `ADMIN_NAME`              | no       | Bootstrap admin display name                                                               |
| `MASTER_ENCRYPTION_KEY`   | yes      | 64-char hex (32 bytes) AES-256-GCM key for provider credentials and stored secrets         |
| `ALLOW_SEED`              | no       | Set to `true` only to enable the admin bootstrap; leave off/unset in deployed environments |
| `ALLOW_DEPLOYED_BOOTSTRAP` | no      | Deployed environments only: set to `true` together with `ALLOW_SEED` for one authorized bootstrap run, then remove both |
| `PADDLE_ENVIRONMENT`      | billing  | `sandbox` or `live`                                                                        |
| `PADDLE_API_KEY`          | billing  | Paddle API key for the matching environment                                                |
| `PADDLE_WEBHOOK_SECRET`   | billing  | Paddle webhook signing secret                                                              |
| `PADDLE_PRICE_ID_STARTER` | billing  | Paddle price ID for the Starter plan                                                       |
| `PADDLE_PRICE_ID_PRO`     | billing  | Paddle price ID for the Pro plan                                                           |
| `PADDLE_PRICE_ID_ENTERPRISE` | billing | Paddle price ID for the Enterprise plan                                                   |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | no | Optional Google OAuth; set both or Google sign-in stays disabled                          |
| `EMAIL_FROM` / `EMAIL_REPLY_TO` | no  | Optional sender/reply-to for transactional auth email when a sending domain is onboarded   |
| `EMAIL_DELIVERY_DISABLED` | no       | Set to `true` to stop transactional email delivery attempts                                |
| `REQUIRE_EMAIL_VERIFICATION` | no    | Requires verified email before sign-in; refused while email delivery is unconfigured        |
| `AI_BUILTIN_KILLSWITCH`   | no       | Set to `1`/`true`/`yes`/`on` to disable built-in AI generation app-wide                    |

The full annotated list is in [`.env.local.example`](.env.local.example).

### Scripts

```bash
pnpm dev                  # Local dev server (vinext + Cloudflare Workers)
pnpm build                # Production build
pnpm start                # Start the production build
pnpm test:unit            # Unit tests (Vitest + jsdom)
pnpm test:workers         # Workers/D1 tests
pnpm test:coverage        # Unit tests with coverage gates (80/70/80/80)
pnpm test:e2e             # Playwright end-to-end tests
pnpm run check            # TypeScript type check
pnpm run lint             # ESLint
pnpm run format:check     # Prettier check
pnpm run openapi:validate # Validate public/openapi.yaml as OpenAPI 3.1
pnpm run preflight:ci     # Read-only repository checks (no local secrets needed)
pnpm run preflight        # Local release checks (reads .env.local and local D1)
pnpm perf                 # Request-profile regression check against committed baselines
pnpm run mutation         # Targeted mutation testing (high-risk modules)
pnpm run mutation:expanded # Expanded mutation testing (scheduled CI set)
```

Performance baselines live in `performance/baseline/` and are documented in
[`PERFORMANCE.md`](PERFORMANCE.md). Mutation testing targets, thresholds, and report
interpretation are documented in [`docs/mutation-testing.md`](docs/mutation-testing.md).

## Project structure

```text
src/
  app/                 Next.js App Router pages, API routes, and /docs
  actions/             Dashboard server actions (session auth, org-scoped)
  components/          Shared UI and layout components
  domain/              Domain errors and shared contracts
  hooks/               Custom React hooks
  lib/
    db/                Drizzle schema, D1 client, and query helpers
    providers/         Email-provider adapters (ten providers)
    ai/                AI catalog, adapters, orchestrator, failover, quotas
    attachments/       Recipient-profile image limits, inspection, encryption, consent policy
    webhooks/          Inbound verification and outbound fan-out/delivery
    email/             Transactional auth email delivery
    scheduling/        One-time schedule creation and serialization
    send-engine.ts     Email orchestration (routing, failover, circuit breaker)
    encryption.ts      AES-256-GCM encryption helpers (WebCrypto)
  types/               Global and Cloudflare Workers types
public/openapi.yaml    OpenAPI 3.1 contract (source of truth for the public API)
drizzle/               SQL migrations and Drizzle journal
tests/                 Unit, integration, workers, e2e, and performance tests
scripts/               Preflight, OpenAPI validation, and deployment helpers
workers/jobs.ts        Queue consumers and scheduled jobs Worker
```

## Beta status

The beta is the production product: plan limits are enforced server-side, the send path is the same
for the dashboard and the API, and there are no hidden stubs. The only deliberate switches are
infrastructure configuration:

- **Recipient-profile images** require an object-storage binding; where it is not provisioned the
  capability is off and the UI says so.
- **Transactional auth email** requires a configured sending domain and delivery binding; while it
  is off, the pages say so instead of pretending a message was sent, and an operator can issue a
  single-use recovery link after out-of-band verification.

The hosted beta is a separate deployment operated by the copyright holder. It may lag the `main`
branch, and the source code in this repository does not prove what a particular deployment runs.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md). Never open a public
issue containing secrets, credentials, or customer data.

## Contributing

Issues are welcome; external pull requests are not accepted for now. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Trademarks

The ESIray name and logo are not covered by the code license. See [TRADEMARKS.md](TRADEMARKS.md).
Third-party attribution notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

Copyright © 2026 RANAIVOSON Miharintsoa Mikaiah.

ESIray is free software licensed under the **GNU Affero General Public License v3.0 only**
(`AGPL-3.0-only`). See [`LICENSE`](LICENSE) for the full license text.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
