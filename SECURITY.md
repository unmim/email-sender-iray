# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue for a security vulnerability.

Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose
**Report a vulnerability**. Include:

- a description of the issue and its impact;
- steps to reproduce (a minimal proof of concept if possible);
- the affected area (hosted service, API, webhook receiver, dashboard, or source code).

Never include real API keys, provider credentials, customer data, or message contents in a report.

This is a small, free-time project: reports are handled on a best-effort basis, with no bug bounty
and no guaranteed response time. Please allow time for a fix before public disclosure.

## Supported versions

The project is in beta. Security fixes are applied to the latest commit on `main`; older commits and
forks are not maintained.

## How credentials are protected

The following behaviour is implemented in this repository:

- **Provider credentials** (email-provider API keys and secrets) are encrypted at rest with
  AES-256-GCM using WebCrypto (`src/lib/encryption.ts`, `src/lib/provider-credentials.ts`). The
  master key is the `MASTER_ENCRYPTION_KEY` environment secret (64 hex characters = 32 bytes). Every
  encryption uses a fresh random 12-byte IV and stores the ciphertext, IV, and authentication tag.
- **Webhook signing secrets** are encrypted at rest with the same scheme.
- **User AI provider keys** are encrypted at rest with the same scheme.
- **Recipient-profile image attachments** are encrypted at rest with the same scheme before being
  stored in the configured private object store (when object storage is provisioned).
- **Public API keys** are never stored in plaintext: only their SHA-256 hash is stored
  (`src/lib/api-keys.ts`, `src/lib/crypto.ts`), and the raw key is shown once when it is created.
- **Operator-issued password-recovery links** store only the SHA-256 hash of the token; links are
  single-use, expire after 30 minutes, and revoke the account's existing sessions.
- **Abuse limits:** sign-up is limited in D1 by client IP (5 per 10 minutes) and by account email
  (3 per hour), and password-reset requests are limited by client IP (5 per 10 minutes) and by
  account email (3 per hour).
- **Encryption and hashing use WebCrypto only** (`crypto.subtle`), never a Node.js `crypto` module.
- **Authentication secrets** (`src/lib/auth.ts`): `BETTER_AUTH_SECRET` is required as exactly 64
  hex characters (32 bytes via `openssl rand -hex 32`) and is validated at auth initialization, so a
  pasted database ID or base64url value fails fast. Use the same value on the app and jobs Workers
  within one environment and different values across environments.
- **Security headers** are emitted per environment from `next.config.ts` via
  `src/lib/security-headers.ts`: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`, a restrictive `Content-Security-Policy` for
  app routes, a docs-scoped CSP that additionally allows the API-reference CDN, and
  `Strict-Transport-Security` in production only. Static assets receive the baseline headers from
  `public/_headers`.
- **Logging is structured and secret-safe** (`src/lib/logging.ts`): events are written as single-line
  JSON with allowlisted fields, sensitive keys redacted, and errors reduced to `name`/`message`/code
  rather than raw error objects. Secrets, credentials, tokens, prompts, and drafts are never logged.
- **Admin bootstrap is hardened** (`src/lib/bootstrap-config.ts`): `ADMIN_PASSWORD` must be at least
  16 characters, must not match common/default/placeholder passwords, and is rejected when it matches
  the email local part. In any deployed environment (non-loopback URL or non-test production
  `NODE_ENV`), bootstrap additionally requires `ALLOW_DEPLOYED_BOOTSTRAP=true`, refuses the
  placeholder `admin@example.com` address, and refuses a missing/weak password without throwing.
- **Release gates:** production deploy and production D1 migration workflows run the read-only
  verification suite (format, lint, typecheck, OpenAPI validation, repo preflight, production
  dependency audit, unit coverage gate, Workers/D1 tests, build target check) on the exact commit
  before the environment approval step. Production migrations are never applied implicitly by a
  deploy; they require the separate manual `Migrate Production D1` workflow with an explicit
  confirmation input and production environment approval. CI pull-request jobs are read-only and use
  no production secrets.
- **Encryption key rotation** follows [`docs/encryption-key-rotation.md`](docs/encryption-key-rotation.md)
  and requires a verified backup and tested recovery path before `MASTER_ENCRYPTION_KEY` is changed.

## Honest limits

- **The operator holds the master key.** Data encrypted at rest with `MASTER_ENCRYPTION_KEY` can be
  decrypted by whoever runs the server that holds the key. Encryption at rest protects against
  database or object-store disclosure, not against the operator.
- **Public source code does not prove what a server runs.** The hosted service may be running a
  different build or configuration from this repository. Do not assume a deployment behaves exactly
  as the code here.
- **Self-hosting is your responsibility.** If you deploy your own instance, you control its secrets,
  provider accounts, billing configuration, and access.
- **Secrets never belong in the repository.** Local secrets live only in `.env.local` (gitignored);
  production secrets are configured as Cloudflare Worker secrets. Do not paste secrets into issues,
  pull requests, or vulnerability reports.
- **No warranty.** This software is provided under the GNU Affero General Public License v3.0 only,
  without warranty of any kind; see `LICENSE`.
