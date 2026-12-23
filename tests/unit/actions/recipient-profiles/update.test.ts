import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/actions/_lib/membership", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/actions/_lib/membership")>();
  return { ...actual, verifyOrgMembershipOrNotFound: vi.fn() };
});

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { updateRecipientProfile } from "@/actions/recipient-profiles/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const EXISTING = {
  id: "rp_001",
  organizationId: "org_001",
  name: "Acme Ops",
  purpose: "Vendor coordination",
  preferences: null,
  tone: "Warm but formal",
  instructions: null,
  createdAt: "2026-10-26T00:00:00.000Z",
  updatedAt: "2026-10-26T00:00:00.000Z",
};

const UPDATED = { ...EXISTING, name: "Acme Ops Team", updatedAt: "2026-10-27T00:00:00.000Z" };

function mockDb(options: {
  existing?: unknown[];
  conflict?: unknown[];
  updated?: unknown[];
}): void {
  let selectCall = 0;
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = selectCall === 0 ? (options.existing ?? []) : (options.conflict ?? []);
      selectCall += 1;
      return Promise.resolve(rows);
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(options.updated ?? []),
    }),
  } as unknown as ReturnType<typeof getDb>);
}

describe("updateRecipientProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("patches only the provided fields and keeps the rest", async () => {
    mockDb({ existing: [EXISTING], updated: [UPDATED] });

    const result = await updateRecipientProfile({
      id: "rp_001",
      organizationId: "org_001",
      name: "Acme Ops Team",
    });

    expect(result).toMatchObject({ id: "rp_001", name: "Acme Ops Team", tone: "Warm but formal" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "recipient_profile.updated" }),
    );
  });

  it("returns NOT_FOUND when the profile does not exist in the organization", async () => {
    mockDb({ existing: [] });

    try {
      await updateRecipientProfile({ id: "rp_missing", organizationId: "org_001" });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });

  it("rejects updates from non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb({ existing: [EXISTING], updated: [UPDATED] });

    try {
      await updateRecipientProfile({ id: "rp_001", organizationId: "org_001", tone: "x" });
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
  });

  it("rejects a rename that collides with another profile name", async () => {
    mockDb({ existing: [EXISTING], conflict: [{ id: "rp_other" }], updated: [UPDATED] });

    try {
      await updateRecipientProfile({
        id: "rp_001",
        organizationId: "org_001",
        name: "Acme Other",
      });
      expect.unreachable("expected CONFLICT");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("CONFLICT");
      expect((error as { statusCode?: number }).statusCode).toBe(409);
    }
  });

  it("validates merged field values against the character limits", async () => {
    mockDb({ existing: [EXISTING], updated: [UPDATED] });

    try {
      await updateRecipientProfile({
        id: "rp_001",
        organizationId: "org_001",
        purpose: "p".repeat(501),
      });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
      expect((error as Error).message).toMatch(/500-character limit/);
    }
  });
});
