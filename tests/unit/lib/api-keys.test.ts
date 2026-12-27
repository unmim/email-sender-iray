import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { apiKeys } from "@/lib/db/schema";
import { verifyApiKey, requireScope, type VerifiedApiKey } from "@/lib/api-keys";
import { sha256Hex } from "@/lib/crypto";
import { AuthenticationError, AuthorizationError } from "@/domain/errors";
import { fakeStripeSecretKey } from "../../helpers/fake-keys";

const mockedGetDb = vi.mocked(getDb);

const KEY = fakeStripeSecretKey("stored");

function mockSelectKey(
  record: {
    id?: string;
    organizationId?: string;
    scopes?: string | null;
    revokedAt?: string | null;
  } | null,
): {
  select: ReturnType<typeof vi.fn>;
  updateSet: ReturnType<typeof vi.fn>;
  updateWhere: ReturnType<typeof vi.fn>;
  updateRun: ReturnType<typeof vi.fn>;
} {
  const updateRun = vi.fn().mockResolvedValue(undefined);
  const updateWhere = vi.fn().mockReturnValue({ run: updateRun });
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const select = vi.fn().mockReturnValue({
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(record ? [record] : []),
  });
  const db = {
    select,
    update: vi.fn().mockReturnValue({
      set: updateSet,
    }),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { select, updateSet, updateWhere, updateRun };
}

describe("verifyApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws when Authorization header is missing", async () => {
    await expect(verifyApiKey(null)).rejects.toThrow("Missing Authorization header");
    await expect(verifyApiKey(null)).rejects.toThrow(AuthenticationError);
    await expect(verifyApiKey(null)).rejects.toMatchObject({
      code: "AUTH_ERROR",
      statusCode: 401,
    });
  });

  it("throws on wrong scheme or missing token", async () => {
    await expect(verifyApiKey("Basic abc")).rejects.toThrow("Invalid Authorization header format");
    await expect(verifyApiKey("Bearer")).rejects.toThrow("Invalid Authorization header format");
    await expect(verifyApiKey("bearer")).rejects.toThrow("Invalid Authorization header format");
  });

  it("throws when key lacks sk_ prefix", async () => {
    await expect(verifyApiKey("Bearer not_a_key")).rejects.toThrow("Invalid API key format");
  });

  it("accepts a case-insensitive bearer scheme", async () => {
    mockSelectKey({
      id: "k1",
      organizationId: "org1",
      scopes: '["send"]',
      revokedAt: null,
    });

    await expect(verifyApiKey(`bearer ${KEY}`)).resolves.toMatchObject({
      apiKeyId: "k1",
      organizationId: "org1",
    });
  });

  it("rejects an empty token after the scheme", async () => {
    await expect(verifyApiKey("Bearer  ")).rejects.toThrow("Invalid Authorization header format");
    await expect(verifyApiKey("Bearer ")).rejects.toThrow("Invalid Authorization header format");
  });

  it("throws when no matching key row", async () => {
    mockSelectKey(null);
    await expect(verifyApiKey(`Bearer ${KEY}`)).rejects.toThrow("Invalid or revoked API key");
  });

  it("throws when key is revoked", async () => {
    mockSelectKey({
      id: "k1",
      organizationId: "org1",
      scopes: '["send"]',
      revokedAt: "2026-01-01T00:00:00.000Z",
    });
    await expect(verifyApiKey(`Bearer ${KEY}`)).rejects.toThrow("Invalid or revoked API key");
  });

  it("returns verified key details and updates lastUsedAt", async () => {
    const spies = mockSelectKey({
      id: "k1",
      organizationId: "org1",
      scopes: '["send","read"]',
      revokedAt: null,
    });

    const result = await verifyApiKey(`Bearer ${KEY}`);
    expect(result).toEqual({
      apiKeyId: "k1",
      organizationId: "org1",
      scopes: ["send", "read"],
    });
    expect(spies.select).toHaveBeenCalledTimes(1);
    const projection = spies.select.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(projection).sort()).toEqual(["id", "organizationId", "revokedAt", "scopes"]);
    expect(projection.revokedAt).toBe(apiKeys.revokedAt);
    expect(projection.scopes).toBe(apiKeys.scopes);
    expect(spies.updateSet).toHaveBeenCalledWith({ lastUsedAt: expect.any(String) });
    const lastUsedAt = (spies.updateSet.mock.calls[0]?.[0] as { lastUsedAt: string }).lastUsedAt;
    expect(Number.isNaN(Date.parse(lastUsedAt))).toBe(false);
    expect(spies.updateWhere).toHaveBeenCalled();
    expect(spies.updateRun).toHaveBeenCalled();
    expect(await sha256Hex(KEY)).toHaveLength(64);
  });

  it("falls back to empty scopes when scopes JSON is invalid", async () => {
    mockSelectKey({
      id: "k1",
      organizationId: "org1",
      scopes: "not-json",
      revokedAt: null,
    });

    const result = await verifyApiKey(`Bearer ${KEY}`);
    expect(result.scopes).toEqual([]);
  });
});

describe("requireScope", () => {
  const verified: VerifiedApiKey = {
    apiKeyId: "k1",
    organizationId: "org1",
    scopes: ["send"],
  };

  it("does not throw when scope is present", () => {
    expect(() => requireScope(verified, "send")).not.toThrow();
  });

  it("throws AuthorizationError when scope is missing", () => {
    expect(() => requireScope(verified, "admin")).toThrow(AuthorizationError);
    expect(() => requireScope(verified, "admin")).toThrow(
      'API key missing required scope: "admin"',
    );
  });
});
