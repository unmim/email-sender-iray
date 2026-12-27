import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { updateEmailMessage } from "@/actions/email-messages/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const EXISTING = { organizationId: "org_001" };

const UPDATED_ROW = {
  id: "msg_001",
  organizationId: "org_001",
  apiKeyId: null,
  idempotencyKey: null,
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: '["a@example.com"]',
  subject: "Hello",
  htmlBody: null,
  textBody: null,
  tag: null,
  status: "delivered",
  scheduledAt: null,
  isTest: 0,
  finalProviderId: "ep_001",
  attemptCount: 2,
  totalCostMicros: "800",
  metadata: "{}",
  createdAt: "2026-09-20T04:00:00.000Z",
  completedAt: "2026-09-20T04:00:10.000Z",
};

function mockUpdateDb(options: {
  existing?: Record<string, unknown>[];
  updated?: Record<string, unknown>[];
}): { update: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> } {
  const update = vi.fn().mockReturnThis();
  const set = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(options.updated ?? []);
  const limit = vi.fn().mockResolvedValue(options.existing ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    update,
    set,
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { update, set };
}

describe("updateEmailMessage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockUpdateDb({ existing: [EXISTING], updated: [UPDATED_ROW] });
  });

  it("updates message fields and returns the serialized row", async () => {
    const { set } = mockUpdateDb({
      existing: [EXISTING],
      updated: [UPDATED_ROW],
    });

    const result = await updateEmailMessage({
      id: "msg_001",
      data: {
        status: "delivered",
        finalProviderId: "ep_001",
        attemptCount: 2,
        totalCostMicros: "800",
        completedAt: "2026-09-20T04:00:10.000Z",
      },
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(set).toHaveBeenCalledWith({
      status: "delivered",
      finalProviderId: "ep_001",
      attemptCount: 2,
      totalCostMicros: "800",
      completedAt: "2026-09-20T04:00:10.000Z",
    });
    expect(result).toEqual(UPDATED_ROW);
  });

  it("allows null finalProviderId and completedAt", async () => {
    const { set } = mockUpdateDb({
      existing: [EXISTING],
      updated: [UPDATED_ROW],
    });

    await updateEmailMessage({
      id: "msg_001",
      data: { finalProviderId: null, completedAt: null },
    });

    expect(set).toHaveBeenCalledWith({
      finalProviderId: null,
      completedAt: null,
    });
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateEmailMessage({ id: "msg_001", data: { status: "delivered" } }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      updateEmailMessage({ id: "", data: { status: "delivered" } }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the message does not exist", async () => {
    mockUpdateDb({ existing: [] });

    await expect(
      updateEmailMessage({ id: "msg_ghost", data: { status: "delivered" } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when no updatable fields are present", async () => {
    const { update } = mockUpdateDb({
      existing: [EXISTING],
      updated: [],
    });

    await expect(updateEmailMessage({ id: "msg_001", data: {} })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("throws 404 when the update affects no row", async () => {
    mockUpdateDb({ existing: [EXISTING], updated: [] });

    await expect(
      updateEmailMessage({ id: "msg_001", data: { status: "delivered" } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(
      updateEmailMessage({ id: "msg_001", data: { status: "delivered" } }),
    ).rejects.toThrow("Not a member of this organization");
  });
});
