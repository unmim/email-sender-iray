import { test as base, expect } from "@playwright/test";

/**
 * Every Playwright test runs against the same local dev server, so every test
 * would otherwise share one client-IP bucket. Both abuse guards key on the
 * client IP:
 *
 * - the ESIray D1 guard (`src/lib/auth-rate-limit.ts`) allows 5 sign-ups per
 *   IP per 10 minutes and 3 per account address per hour;
 * - Better Auth's built-in limiter allows 3 sign-up attempts per IP per
 *   10 seconds.
 *
 * A local dev server receives neither `cf-connecting-ip` nor `x-forwarded-for`,
 * so every request lands in the shared `unknown` bucket and a suite with more
 * than five sign-ups fails for the wrong reason.
 *
 * The fix gives each test its own client IP from the RFC 1918 range. This
 * exercises the real per-IP limits instead of bypassing them, and it cannot
 * weaken production: on Cloudflare the edge always sets `cf-connecting-ip`,
 * which both guards read before the `x-forwarded-for` fallback.
 */
const WORKER_INDEX = Number.parseInt(process.env.TEST_WORKER_INDEX ?? "0", 10) || 0;

let clientIpCounter = 0;

function nextClientIp(): string {
  clientIpCounter += 1;
  const thirdOctet = (clientIpCounter >> 8) & 0xff;
  const fourthOctet = clientIpCounter & 0xff;
  return `10.${WORKER_INDEX}.${thirdOctet}.${fourthOctet}`;
}

export const test = base.extend({
  context: async ({ context }, provideFixture) => {
    await context.setExtraHTTPHeaders({ "x-forwarded-for": nextClientIp() });
    await provideFixture(context);
  },
});

export { expect };
