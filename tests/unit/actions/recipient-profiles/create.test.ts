import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/plan-limits", () => ({
  assertRecipientProfileCap: vi.fn(),
  getOrgPlanLimits: vi.fn(),
  assertProviderCap: vi.fn(),
  assertRoutingRuleCap: vi.fn(),
  assertTeamMemberCap: vi.fn(),
  assertSendingDomainCap: vi.fn(),
  assertAuditLogAccess: vi.fn(),
  getActivePlanForOrg: vi.fn(),
  getLogRetentionCutoff: vi.fn(),
  isUnlimited: vi.fn(),
  isWithinLimit: vi.fn(),
  parsePlanFeatures: vi.fn(),
  FREE_PLAN_LIMITS: {
    maxProviders: 2,
    maxRoutingRules: 5,
    maxSendingDomains: 1,
    maxTeamMembers: 3,
    maxRecipientProfiles: 3,
    aiRequestsPerDay: 10,
    volumePerMonth: 500,
    logRetentionDays: 7,
  },
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { assertRecipientProfileCap } from "@/lib/plan-limits";
import { createRecipientProfile } from "@/actions/recipient-profiles/create";
import { PlanLimitError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedProfileCap = vi.mocked(assertRecipientProfileCap);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const PROFILE_ROW = {
  id: "rp_001",
  organizationId: "org_001",
  name: "Acme Ops",
  purpose: "Vendor coordination",
  preferences: null,
  tone: null,
  instructions: null,
  createdAt: "2026-10-27T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
};

function mockDb(options: { existing?: unknown[]; inserted?: unknown[] }): {
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(options.existing ?? []),
    insert: vi.fn().mockReturnThis(),
    values,
    returning: vi.fn().mockResolvedValue(options.inserted ?? []),
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

const BASE_INPUT = { organizationId: "org_001", name: "Acme Ops" };

describe("createRecipientProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedProfileCap.mockResolvedValue(undefined);
  });

  it("validates input and stores a new profile with sanitized optional fields", async () => {
    const { values } = mockDb({ existing: [], inserted: [PROFILE_ROW] });

    const input = {
      ...BASE_INPUT,
      purpose: "  Vendor coordination  ",
      tone: "  Warm but formal  ",
    };
    const result = await createRecipientProfile(input);

    expect(result).toMatchObject({
      id: "rp_001",
      organizationId: "org_001",
      name: "Acme Ops",
      createdAt: "2026-10-27T00:00:00.000Z",
    });
    const payload = values.mock.calls[0]?.[0] as {
      name: string;
      purpose: string | null;
      tone: string | null;
      preferences: string | null;
    };
    expect(payload.name).toBe("Acme Ops");
    expect(payload.purpose).toBe("Vendor coordination");
    expect(payload.tone).toBe("Warm but formal");
    expect(payload.preferences).toBeNull();
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "recipient_profile.created",
        targetType: "recipient_profile",
      }),
    );
  });

  it("rejects an empty name", async () => {
    mockDb({ existing: [], inserted: [PROFILE_ROW] });

    try {
      await createRecipientProfile({ organizationId: "org_001", name: "   " });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects fields over their character limits", async () => {
    mockDb({ existing: [], inserted: [PROFILE_ROW] });

    try {
      await createRecipientProfile({ ...BASE_INPUT, tone: "t".repeat(301) });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
      expect((error as Error).message).toMatch(/300-character limit/);
    }
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb({ existing: [], inserted: [PROFILE_ROW] });

    try {
      await createRecipientProfile(BASE_INPUT);
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("FORBIDDEN");
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
  });

  it("blocks creation once the plan's profile cap is reached", async () => {
    mockedProfileCap.mockRejectedValue(
      new PlanLimitError("Your plan allows up to 3 recipient profiles", "maxRecipientProfiles"),
    );
    mockDb({ existing: [], inserted: [PROFILE_ROW] });

    try {
      await createRecipientProfile(BASE_INPUT);
      expect.unreachable("expected ProfileLimitsError");
    } catch (error) {
      expect(error).toBeInstanceOf(PlanLimitError);
    }
  });

  it("rejects a duplicate profile name with a conflict error", async () => {
    mockDb({ existing: [{ id: "rp_dupes" }], inserted: [] });

    try {
      await createRecipientProfile(BASE_INPUT);
      expect.unreachable("expected CONFLICT");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("CONFLICT");
      expect((error as { statusCode?: number }).statusCode).toBe(409);
    }
  });

  it("rejects a unique-constraint race with the same conflict error", async () => {
    const values = vi.fn().mockReturnThis();
    const constraint = new Error("Failed query: insert", {
      cause: new Error("D1_ERROR: UNIQUE constraint failed: recipient_profiles.name"),
    });
    mockedGetDb.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
      insert: vi.fn().mockReturnThis(),
      values,
      returning: vi.fn().mockRejectedValue(constraint),
    } as unknown as ReturnType<typeof getDb>);

    try {
      await createRecipientProfile(BASE_INPUT);
      expect.unreachable("expected CONFLICT");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("CONFLICT");
    }
  });
});
