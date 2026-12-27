import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { resolveProviderById } from "@/lib/routing";
import type { ProviderHealth } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);

const PROVIDER_ROW = {
  id: "ep_001",
  providerId: "cat_resend",
  displayName: "My Resend",
  encryptedCredentials: "enc_123",
  isEnabled: true,
  priority: 10,
  costPerEmailMicros: "400",
  dailyLimit: null,
  monthlyLimit: null,
  providerSlug: "resend",
};

const HEALTH_ROW: ProviderHealth = {
  id: "ph_001",
  emailProviderId: "ep_001",
  status: "healthy",
  consecutiveFailures: 0,
  lastFailureAt: null,
  lastSuccessAt: "2025-09-01T00:00:00.000Z",
  circuitOpenUntil: null,
  updatedAt: "2025-09-01T00:00:00.000Z",
};

function createQueryChain(rowsByCall: Record<string, unknown>[][]) {
  let call = 0;
  return {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = rowsByCall[call] ?? [];
      call += 1;
      return Promise.resolve(rows);
    }),
  };
}

function mockDb(rowsByCall: Record<string, unknown>[][]): void {
  mockedGetDb.mockReturnValue(createQueryChain(rowsByCall) as unknown as ReturnType<typeof getDb>);
}

describe("resolveProviderById", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the provider with health info scoped to the org", async () => {
    mockDb([[PROVIDER_ROW], [HEALTH_ROW]]);

    const result = await resolveProviderById("org_001", "ep_001");

    expect(result).not.toBeNull();
    expect(result?.id).toBe("ep_001");
    expect(result?.providerSlug).toBe("resend");
    expect(result?.displayName).toBe("My Resend");
    expect(result?.encryptedCredentials).toBe("enc_123");
    expect(result?.health?.status).toBe("healthy");
    expect(result?.health?.consecutiveFailures).toBe(0);
  });

  it("returns null when the provider does not exist in the org", async () => {
    mockDb([[]]);

    const result = await resolveProviderById("org_001", "ep_missing");

    expect(result).toBeNull();
  });

  it("returns the provider with null health when no health record exists", async () => {
    mockDb([[PROVIDER_ROW], []]);

    const result = await resolveProviderById("org_001", "ep_001");

    expect(result).not.toBeNull();
    expect(result?.health).toBeNull();
  });

  it("does not filter by enabled state or circuit breaker", async () => {
    const openCircuitHealth: ProviderHealth = {
      ...HEALTH_ROW,
      status: "down",
      consecutiveFailures: 5,
      circuitOpenUntil: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    };
    mockDb([[{ ...PROVIDER_ROW, isEnabled: false }], [openCircuitHealth]]);

    const result = await resolveProviderById("org_001", "ep_001");

    expect(result).not.toBeNull();
    expect(result?.isEnabled).toBe(false);
    expect(result?.health?.circuitOpenUntil).not.toBeNull();
  });
});
