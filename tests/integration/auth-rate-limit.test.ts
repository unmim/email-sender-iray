import { env } from "cloudflare:workers";
import { describe, it, expect, beforeEach } from "vitest";
import {
  PASSWORD_RESET_EMAIL_POLICY,
  SIGN_UP_EMAIL_POLICY,
  SIGN_UP_IP_POLICY,
  enforceAuthLimits,
  guardAuthRequest,
} from "@/lib/auth-rate-limit";

const IP_A = "203.0.113.7";
const IP_B = "198.51.100.1";

const NOW = new Date("2026-11-16T10:00:00.000Z").getTime();

function signUpRequest(ip: string, email: string, now: number = NOW): Promise<Response | null> {
  return guardAuthRequest(
    new Request("https://esiray.test/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ email, password: "a-long-enough-password" }),
    }),
    now,
  );
}

describe("Auth abuse limits on real D1", () => {
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM rate_limits");
  });

  it("allows the per-address budget and rejects the next attempt", async () => {
    for (let attempt = 0; attempt < SIGN_UP_IP_POLICY.limit; attempt += 1) {
      const result = await enforceAuthLimits(
        "sign-up",
        { clientIp: IP_A, email: `new-${attempt}@esiray.test` },
        NOW,
      );
      expect(result).toBeNull();
    }

    const blocked = await enforceAuthLimits(
      "sign-up",
      { clientIp: IP_A, email: "one-too-many@esiray.test" },
      NOW,
    );

    expect(blocked).toMatchObject({ allowed: false, limit: SIGN_UP_IP_POLICY.limit });
    expect(blocked?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("cannot be bypassed by parallel attempts — the budget holds exactly", async () => {
    const results = await Promise.all(
      Array.from({ length: SIGN_UP_IP_POLICY.limit * 3 }, (_unused, index) =>
        enforceAuthLimits(
          "sign-up",
          { clientIp: IP_A, email: `parallel-${index}@esiray.test` },
          NOW,
        ),
      ),
    );

    const allowed = results.filter((result) => result === null);
    expect(allowed).toHaveLength(SIGN_UP_IP_POLICY.limit);
  });

  it("limits one address independently of the caller address", async () => {
    const email = "target@esiray.test";
    for (let attempt = 0; attempt < SIGN_UP_EMAIL_POLICY.limit; attempt += 1) {
      expect(await enforceAuthLimits("sign-up", { clientIp: IP_A, email }, NOW)).toBeNull();
    }

    const blocked = await enforceAuthLimits("sign-up", { clientIp: IP_B, email }, NOW);
    expect(blocked).toMatchObject({ allowed: false, limit: SIGN_UP_EMAIL_POLICY.limit });

    expect(
      await enforceAuthLimits("sign-up", { clientIp: IP_B, email: "other@esiray.test" }, NOW),
    ).toBeNull();
  });

  it("treats differently cased addresses as one bucket", async () => {
    const attempts = ["Target@ESIray.test", "target@esiray.TEST", "TARGET@esiray.test"];

    for (const email of attempts) {
      expect(await enforceAuthLimits("sign-up", { clientIp: "192.0.2.10", email }, NOW)).toBeNull();
    }

    expect(
      await enforceAuthLimits(
        "sign-up",
        { clientIp: "192.0.2.11", email: "target@esiray.test" },
        NOW,
      ),
    ).toMatchObject({ allowed: false });
  });

  it("keeps sign-up and password-reset budgets separate for the same address", async () => {
    const email = "shared@esiray.test";
    for (let attempt = 0; attempt < SIGN_UP_EMAIL_POLICY.limit; attempt += 1) {
      await enforceAuthLimits("sign-up", { clientIp: "192.0.2.20", email }, NOW);
    }
    expect(
      await enforceAuthLimits("sign-up", { clientIp: "192.0.2.20", email }, NOW),
    ).toMatchObject({ allowed: false });

    expect(
      await enforceAuthLimits("password-reset", { clientIp: "192.0.2.20", email }, NOW),
    ).toBeNull();
  });

  it("answers 429 through the request guard once the budget is spent", async () => {
    for (let attempt = 0; attempt < SIGN_UP_IP_POLICY.limit; attempt += 1) {
      expect(await signUpRequest(IP_A, `guard-${attempt}@esiray.test`)).toBeNull();
    }

    const response = await signUpRequest(IP_A, "guard-blocked@esiray.test");

    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBeTruthy();
    await expect(response?.json()).resolves.toEqual({
      message: "Too many requests. Please try again later.",
    });
  });

  it("does not leak the address into the stored limiter key", async () => {
    await enforceAuthLimits(
      "password-reset",
      { clientIp: IP_A, email: "private@esiray.test" },
      NOW,
    );

    const rows = (await env.DB.prepare("SELECT key FROM rate_limits").all()) as unknown as {
      results: Array<{ key: string }>;
    };
    const keys = rows.results.map((row) => row.key);

    expect(keys).toHaveLength(2);
    expect(keys.some((key) => key.startsWith("auth-password-reset:ip:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("auth-password-reset:email:"))).toBe(true);
    expect(keys.join(" ")).not.toContain("private@esiray.test");
  });

  it("stores a scale-independent expiry so the purge can reclaim the rows", async () => {
    await enforceAuthLimits("sign-up", { clientIp: IP_A, email: "expiry@esiray.test" }, NOW);

    const rows = (await env.DB.prepare(
      "SELECT window_start, expires_at FROM rate_limits",
    ).all()) as unknown as { results: Array<{ window_start: number; expires_at: number }> };

    for (const row of rows.results) {
      expect(row.expires_at).toBeGreaterThan(row.window_start);
      expect(row.expires_at * 1000).toBeGreaterThan(NOW);
    }
  });
});
