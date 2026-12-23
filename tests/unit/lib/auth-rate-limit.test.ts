import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...actual, checkRateLimitWindow: vi.fn() };
});

vi.mock("@/lib/email/config", () => ({
  getEmailDeliveryCapability: vi.fn(),
}));

import { checkRateLimitWindow, type RateLimitResult } from "@/lib/rate-limit";
import { getEmailDeliveryCapability } from "@/lib/email/config";
import type { EmailDeliveryCapability } from "@/lib/email/types";
import { sha256Hex } from "@/lib/crypto";
import {
  AUTH_RATE_LIMIT_MESSAGE,
  PASSWORD_RESET_EMAIL_POLICY,
  PASSWORD_RESET_IP_POLICY,
  SIGN_UP_EMAIL_POLICY,
  SIGN_UP_IP_POLICY,
  enforceAuthLimits,
  guardAuthRequest,
  rateLimitResponse,
  resolveClientIp,
  resolveGuardedAction,
} from "@/lib/auth-rate-limit";

const mockedCheck = vi.mocked(checkRateLimitWindow);
const mockedCapability = vi.mocked(getEmailDeliveryCapability);

const NOW = new Date("2026-11-16T10:00:00.000Z").getTime();

const ALLOWED: RateLimitResult = { allowed: true, limit: 5, remaining: 4, retryAfterSeconds: 0 };
const BLOCKED: RateLimitResult = { allowed: false, limit: 5, remaining: 0, retryAfterSeconds: 42 };

function capability(enabled: boolean): EmailDeliveryCapability {
  return {
    configured: enabled,
    enabled,
    provider: enabled ? "cloudflare-email-service" : null,
    sender: enabled ? "no-reply@esiray.test" : null,
    reason: enabled ? null : "binding-not-configured",
    issues: [],
  };
}

function authRequest(
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Request {
  return new Request(`https://esiray.test/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

describe("resolveGuardedAction", () => {
  it("matches the sign-up endpoint under any base path", () => {
    expect(resolveGuardedAction("/api/auth/sign-up/email")).toBe("sign-up");
    expect(resolveGuardedAction("/auth/sign-up/email")).toBe("sign-up");
  });

  it("matches the password-reset endpoint", () => {
    expect(resolveGuardedAction("/api/auth/request-password-reset")).toBe("password-reset");
  });

  it("ignores every other auth endpoint", () => {
    expect(resolveGuardedAction("/api/auth/sign-in/email")).toBeNull();
    expect(resolveGuardedAction("/api/auth/sign-up/social")).toBeNull();
    expect(resolveGuardedAction("/api/auth/get-session")).toBeNull();
    expect(resolveGuardedAction("/api/auth/reset-password")).toBeNull();
  });
});

describe("resolveClientIp", () => {
  it("prefers the Cloudflare client IP header", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.1, 198.51.100.2",
    });

    expect(resolveClientIp(headers)).toBe("203.0.113.7");
  });

  it("falls back to the first forwarded address", () => {
    expect(resolveClientIp(new Headers({ "x-forwarded-for": "198.51.100.1, 198.51.100.2" }))).toBe(
      "198.51.100.1",
    );
  });

  it("returns null when no client address was forwarded", () => {
    expect(resolveClientIp(new Headers())).toBeNull();
    expect(resolveClientIp(new Headers({ "cf-connecting-ip": "  " }))).toBeNull();
  });
});

describe("enforceAuthLimits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedCheck.mockResolvedValue(ALLOWED);
  });

  it("meters sign-up attempts per client address, then per address hash", async () => {
    const result = await enforceAuthLimits(
      "sign-up",
      { clientIp: "203.0.113.7", email: "New.User@ESIray.test" },
      NOW,
    );

    expect(result).toBeNull();
    expect(mockedCheck).toHaveBeenCalledTimes(2);
    expect(mockedCheck).toHaveBeenNthCalledWith(
      1,
      "auth-sign-up:ip:203.0.113.7",
      SIGN_UP_IP_POLICY,
      NOW,
    );
    const emailKey = mockedCheck.mock.calls[1]?.[0] as string;
    expect(emailKey).toBe(`auth-sign-up:email:${await sha256Hex("new.user@esiray.test")}`);
    expect(emailKey).not.toContain("esiray.test");
    expect(mockedCheck.mock.calls[1]?.[1]).toEqual(SIGN_UP_EMAIL_POLICY);
  });

  it("uses the password-reset policies for the reset endpoint", async () => {
    await enforceAuthLimits(
      "password-reset",
      { clientIp: "203.0.113.7", email: "user@esiray.test" },
      NOW,
    );

    expect(mockedCheck.mock.calls[0]?.[1]).toEqual(PASSWORD_RESET_IP_POLICY);
    expect(mockedCheck.mock.calls[1]?.[1]).toEqual(PASSWORD_RESET_EMAIL_POLICY);
    expect(mockedCheck.mock.calls[0]?.[0]).toBe("auth-password-reset:ip:203.0.113.7");
  });

  it("blocks on the address limit before spending a second write", async () => {
    mockedCheck.mockResolvedValueOnce(BLOCKED);

    const result = await enforceAuthLimits(
      "sign-up",
      { clientIp: "203.0.113.7", email: "user@esiray.test" },
      NOW,
    );

    expect(result).toEqual(BLOCKED);
    expect(mockedCheck).toHaveBeenCalledTimes(1);
  });

  it("blocks on the per-address limit", async () => {
    mockedCheck.mockResolvedValueOnce(ALLOWED).mockResolvedValueOnce(BLOCKED);

    const result = await enforceAuthLimits(
      "sign-up",
      { clientIp: "203.0.113.7", email: "user@esiray.test" },
      NOW,
    );

    expect(result).toEqual(BLOCKED);
    expect(mockedCheck).toHaveBeenCalledTimes(2);
  });

  it("skips the address check when the request carried no email", async () => {
    const result = await enforceAuthLimits(
      "sign-up",
      { clientIp: "203.0.113.7", email: null },
      NOW,
    );

    expect(result).toBeNull();
    expect(mockedCheck).toHaveBeenCalledTimes(1);
  });

  it("shares one bucket when the client address is unknown", async () => {
    await enforceAuthLimits("password-reset", { clientIp: null, email: null }, NOW);

    expect(mockedCheck.mock.calls[0]?.[0]).toBe("auth-password-reset:ip:unknown");
  });
});

describe("rateLimitResponse", () => {
  it("answers 429 with a retry hint and the generic message", async () => {
    const response = rateLimitResponse(BLOCKED);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(response.headers.get("x-retry-after")).toBe("42");
    await expect(response.json()).resolves.toEqual({ message: AUTH_RATE_LIMIT_MESSAGE });
  });

  it("never advertises a retry delay below one second", () => {
    const response = rateLimitResponse({ ...BLOCKED, retryAfterSeconds: 0 });

    expect(response.headers.get("retry-after")).toBe("1");
  });
});

describe("guardAuthRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedCheck.mockResolvedValue(ALLOWED);
    mockedCapability.mockReturnValue(capability(true));
  });

  it("ignores endpoints that are not guarded", async () => {
    const response = await guardAuthRequest(
      authRequest("/sign-in/email", { body: { email: "user@esiray.test" } }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck).not.toHaveBeenCalled();
  });

  it("lets a sign-up attempt through when both buckets have room", async () => {
    const response = await guardAuthRequest(
      authRequest("/sign-up/email", {
        body: { email: " New.User@ESIray.test ", password: "super-secret" },
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck.mock.calls[1]?.[0]).toBe(
      `auth-sign-up:email:${await sha256Hex("new.user@esiray.test")}`,
    );
  });

  it("answers 429 when the sign-up bucket is exhausted", async () => {
    mockedCheck.mockResolvedValue(BLOCKED);

    const response = await guardAuthRequest(
      authRequest("/sign-up/email", {
        body: { email: "user@esiray.test" },
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      NOW,
    );

    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBe("42");
  });

  it("keeps metering a malformed sign-up body by address alone", async () => {
    const response = await guardAuthRequest(
      new Request("https://esiray.test/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.1" },
        body: "{not-json",
      }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck).toHaveBeenCalledTimes(1);
    expect(mockedCheck.mock.calls[0]?.[0]).toBe("auth-sign-up:ip:198.51.100.1");
  });

  it("does not meter password resets while email delivery is unavailable", async () => {
    mockedCapability.mockReturnValue(capability(false));

    const response = await guardAuthRequest(
      authRequest("/request-password-reset", { body: { email: "user@esiray.test" } }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck).not.toHaveBeenCalled();
  });

  it("meters password resets once delivery is enabled", async () => {
    const response = await guardAuthRequest(
      authRequest("/request-password-reset", {
        body: { email: "user@esiray.test" },
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck).toHaveBeenCalledTimes(2);
    expect(mockedCheck.mock.calls[0]?.[0]).toBe("auth-password-reset:ip:203.0.113.7");
  });

  it("ignores a non-string email instead of hashing it", async () => {
    const response = await guardAuthRequest(
      authRequest("/sign-up/email", { body: { email: { toString: "x" } } }),
      NOW,
    );

    expect(response).toBeNull();
    expect(mockedCheck).toHaveBeenCalledTimes(1);
  });
});
