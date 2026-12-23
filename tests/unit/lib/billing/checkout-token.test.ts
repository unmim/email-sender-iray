import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signCheckoutToken, verifyCheckoutToken } from "@/lib/billing/checkout-token";

const TEST_KEY = "3c".repeat(32);
const NOW = 1_750_000_000_000;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MASTER_ENCRYPTION_KEY", TEST_KEY);
  delete (globalThis as { __masterEncryptionKey?: string }).__masterEncryptionKey;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("checkout tokens", () => {
  it("round-trips a signed token", async () => {
    const token = await signCheckoutToken({ organizationId: "org_001", planSlug: "pro" }, NOW);

    const payload = await verifyCheckoutToken(token, NOW + 1000);

    expect(payload).toEqual({
      organizationId: "org_001",
      planSlug: "pro",
      expiresAt: NOW + 24 * 60 * 60 * 1000,
    });
  });

  it("accepts a token at the exact expiry boundary", async () => {
    const token = await signCheckoutToken({ organizationId: "org_001", planSlug: "starter" }, NOW);

    const payload = await verifyCheckoutToken(token, NOW + 24 * 60 * 60 * 1000);

    expect(payload).not.toBeNull();
  });

  it("rejects an expired token", async () => {
    const token = await signCheckoutToken({ organizationId: "org_001", planSlug: "pro" }, NOW);

    const payload = await verifyCheckoutToken(token, NOW + 24 * 60 * 60 * 1000 + 1);

    expect(payload).toBeNull();
  });

  it("rejects a tampered payload (forged base64 with copied signature)", async () => {
    const token = await signCheckoutToken({ organizationId: "org_001", planSlug: "starter" }, NOW);
    const [version, , mac] = token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({
        organizationId: "org_victim",
        planSlug: "enterprise",
        expiresAt: NOW + 24 * 60 * 60 * 1000,
      }),
    ).toString("base64url");

    const payload = await verifyCheckoutToken(`${version}.${forgedPayload}.${mac}`, NOW);

    expect(payload).toBeNull();
  });

  it("rejects a token signed with a different master key", async () => {
    const token = await signCheckoutToken({ organizationId: "org_001", planSlug: "pro" }, NOW);

    vi.stubEnv("MASTER_ENCRYPTION_KEY", "ab".repeat(32));
    delete (globalThis as { __masterEncryptionKey?: string }).__masterEncryptionKey;

    const payload = await verifyCheckoutToken(token, NOW + 1000);

    expect(payload).toBeNull();
  });

  it("rejects malformed inputs", async () => {
    expect(await verifyCheckoutToken(null, NOW)).toBeNull();
    expect(await verifyCheckoutToken(undefined, NOW)).toBeNull();
    expect(await verifyCheckoutToken("", NOW)).toBeNull();
    expect(await verifyCheckoutToken("v2.abc.def", NOW)).toBeNull();
    expect(await verifyCheckoutToken("not-a-token", NOW)).toBeNull();
    expect(await verifyCheckoutToken("v1.!!!.def", NOW)).toBeNull();
  });

  it("rejects a payload with missing or invalid fields", async () => {
    const encode = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString("base64url");

    const base64 = encode({
      organizationId: "org_001",
      expiresAt: NOW + 1000,
    });

    const payload = await verifyCheckoutToken(`v1.${base64}.deadbeef`, NOW);
    expect(payload).toBeNull();
  });
});
