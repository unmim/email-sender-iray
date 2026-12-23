# Contributing

## Issues

Bug reports and feature ideas are welcome through GitHub Issues.

A useful issue includes:

- what you expected to happen and what actually happened;
- clear steps to reproduce (or a minimal example request, without real credentials or personal data);
- the area concerned (API, dashboard, webhook receiver, provider adapter, documentation);
- your environment when self-hosting (not required for hosted-service reports).

Please never include API keys, provider credentials, webhook signing secrets, customer email
addresses, or message contents. Redact tokens and headers before pasting logs or requests.

## Pull requests

External pull requests are **not accepted for now**. This is a small project maintained in free
time; unsolicited patches add review and security burden that the maintainer cannot currently
sustain. You are welcome to open an issue that describes the problem or the change you would like
to see.

If you fork the project, you are free to maintain your own fork under the terms of the
AGPL-3.0-only license (see `LICENSE` and `TRADEMARKS.md`).

## Security reports

Do not report vulnerabilities through public issues. Follow `SECURITY.md` and use GitHub's private
vulnerability reporting.

## Development

The README's "Getting started" section documents the local setup, environment variables, and the
quality commands (`pnpm run check`, `pnpm run lint`, `pnpm run format:check`, `pnpm run test:unit`,
`pnpm run test:coverage`, `pnpm run test:workers`, `pnpm run build`, `pnpm run preflight:ci`,
`pnpm run openapi:validate`).
