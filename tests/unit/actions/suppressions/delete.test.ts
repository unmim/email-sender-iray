import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { deleteSuppression } from "@/actions/suppressions/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const SUPPRESSION_ROW = {
  id: "sup_001",
  organizationId: "org_001",
  emailAddress: "blocked@example.com",
  reason: "bounced",
  sourceProviderId: "ep_001",
  sourceEventId: null,
  note: null,
  createdAt: "2026-09-20T04:00:00.000Z",
};

function mockDeleteDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return returning;
}

describe("deleteSuppression", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDeleteDb([SUPPRESSION_ROW]);
  });

  it("deletes the suppression and returns the serialized row", async () => {
    const result = await deleteSuppression({
      id: "sup_001",
      organizationId: "org_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(SUPPRESSION_ROW);
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      deleteSuppression({ id: "sup_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(deleteSuppression({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when no suppression was deleted", async () => {
    mockDeleteDb([]);

    await expect(
      deleteSuppression({ id: "sup_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(deleteSuppression({ id: "sup_001", organizationId: "org_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a suppression.deleted audit log after delete", async () => {
    await deleteSuppression({ id: "sup_001", organizationId: "org_001" });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "suppression.deleted",
        targetType: "suppression",
        targetId: "sup_001",
        metadata: { emailAddress: "blocked@example.com", reason: "bounced" },
      }),
    );
  });
});
