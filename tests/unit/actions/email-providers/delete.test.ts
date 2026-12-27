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
import { deleteEmailProvider } from "@/actions/email-providers/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const PROVIDER_ROW = {
  id: "ep_001",
  organizationId: "org_001",
  providerId: "resend",
  displayName: "Resend Prod",
  encryptedCredentials: "enc",
  encryptedWebhookSecret: null,
  encryptionKeyVersion: 1,
  isEnabled: 1,
  priority: 100,
  costPerEmailMicros: "0",
  dailyLimit: null,
  monthlyLimit: null,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

function drizzleWrappedFkError(): Error {
  const d1Error = new Error(
    "D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)",
  );
  return new Error(
    'Failed query: delete from "email_providers" where "email_providers"."id" = ? returning "id", "organization_id", "provider_id"',
    { cause: d1Error },
  );
}

function mockDeleteChain(options: {
  rows: Record<string, unknown>[];
  returningError?: Error;
}): void {
  const chain = {
    delete: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    returning: options.returningError
      ? vi.fn().mockRejectedValue(options.returningError)
      : vi.fn().mockResolvedValue(options.rows),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

describe("deleteEmailProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDeleteChain({ rows: [PROVIDER_ROW] });
  });

  it("deletes the provider and returns only its id", async () => {
    const result = await deleteEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
    });

    expect(result).toEqual({ id: "ep_001" });
  });

  it("records a provider.disconnected audit log after deletion", async () => {
    await deleteEmailProvider({ id: "ep_001", organizationId: "org_001" });

    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "provider.disconnected",
      targetType: "email_provider",
      targetId: "ep_001",
      metadata: { providerId: "resend", displayName: "Resend Prod" },
    });
  });

  it("allows admins but rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      deleteEmailProvider({ id: "ep_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(deleteEmailProvider({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("throws 404 when no provider was deleted", async () => {
    mockDeleteChain({ rows: [] });

    await expect(
      deleteEmailProvider({ id: "ep_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("returns 409 instead of crashing when the provider is referenced by send history", async () => {
    mockDeleteChain({
      rows: [],
      returningError: drizzleWrappedFkError(),
    });

    await expect(
      deleteEmailProvider({ id: "ep_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: expect.stringContaining("Disable it instead"),
    });
  });

  it("propagates unrelated database errors untouched", async () => {
    const unrelated = new Error("D1_ERROR: database is locked");
    mockDeleteChain({ rows: [], returningError: unrelated });

    await expect(deleteEmailProvider({ id: "ep_001", organizationId: "org_001" })).rejects.toBe(
      unrelated,
    );
  });
});
