/**
 * A client address for one measured scenario.
 *
 * The scenarios that need a session sign up a throwaway account, and ESIray's
 * sign-up guard allows 5 sign-ups per client IP per 10 minutes. A local server
 * receives neither `cf-connecting-ip` nor `x-forwarded-for`, so every measured
 * sign-up would land in the shared `unknown` bucket — and the second perf run
 * inside the same window would be blocked with a `429` for the wrong reason.
 *
 * Giving each scenario its own address from the RFC 1918 range keeps the
 * measurement independent of how often the suite runs. It exercises the real
 * per-IP limits instead of bypassing them, and it cannot weaken production: on
 * Cloudflare the edge always sets `cf-connecting-ip`, which both guards read
 * before the `x-forwarded-for` fallback.
 *
 * The Playwright suite applies the same fix (see `tests/e2e/fixtures.ts`).
 */

/**
 * The second octet of every address this module hands out.
 *
 * It is `253` so the addresses cannot collide with the Playwright suite's
 * `10.<worker index>.<octet>.<octet>` addresses, which use a low worker index.
 */
const ADDRESS_SECOND_OCTET = 253;

/**
 * Creates an allocator that hands out one distinct client address per call.
 *
 * The counter is seeded from the clock, so two runs of the perf suite — the
 * second one minutes later — use different addresses and therefore different
 * rate-limit buckets. That matters because the perf runner measures against the
 * **local** D1, whose `rate_limits` rows outlive a single run: without the
 * seed, a second run inside the same 10-minute window would re-use the first
 * run's buckets and could be blocked for the wrong reason.
 *
 * Within one run the counter only ever increases, so no address repeats until
 * 65,536 scenarios have been measured.
 */
export function createClientIpAllocator(seedSeconds: number = currentEpochSeconds()): () => string {
  let counter = seedSeconds % 65536;

  return function nextClientIp(): string {
    counter = (counter + 1) % 65536;
    const thirdOctet = (counter >> 8) & 0xff;
    const fourthOctet = counter & 0xff;
    return `10.${ADDRESS_SECOND_OCTET}.${thirdOctet}.${fourthOctet}`;
  };
}

function currentEpochSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
