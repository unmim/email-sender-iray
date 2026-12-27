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
import { createSuppression } from "@/actions/suppressions/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const INSERTED_ROW = {
  id: "sup_001",
  organizationId: "org_001",
  emailAddress: "blocked@example.com",
  reason: "bounced",
  sourceProviderId: "ep_001",
  sourceEventId: "evt_001",
  note: "Hard bounce",
  createdAt: "2026-09-20T04:00:00.000Z",
};

const BASE_INPUT = {
  organizationId: "org_001",
  emailAddress: "blocked@example.com",
  reason: "bounced" as const,
};

function mockCreateDb(options: {
  existing?: Record<string, unknown>[];
  inserted?: Record<string, unknown>[];
}): { values: ReturnType<typeof vi.fn> } {
  const values = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(options.inserted ?? []);
  const limit = vi.fn().mockResolvedValue(options.existing ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    insert: vi.fn().mockReturnThis(),
    values,
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

describe("createSuppression", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockCreateDb({ existing: [], inserted: [INSERTED_ROW] });
  });

  it("inserts the suppression with source fields after the duplicate check", async () => {
    const { values } = mockCreateDb({
      existing: [],
      inserted: [INSERTED_ROW],
    });

    const result = await createSuppression({
      ...BASE_INPUT,
      sourceProviderId: "ep_001",
      sourceEventId: "evt_001",
      note: "Hard bounce",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        emailAddress: "blocked@example.com",
        reason: "bounced",
        sourceProviderId: "ep_001",
        sourceEventId: "evt_001",
        note: "Hard bounce",
      }),
    );
    expect(result).toEqual(INSERTED_ROW);
  });

  it("normalizes the email address to trimmed lowercase", async () => {
    const { values } = mockCreateDb({
      existing: [],
      inserted: [INSERTED_ROW],
    });

    await createSuppression({
      ...BASE_INPUT,
      emailAddress: "  Blocked@Example.COM  ",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ emailAddress: "blocked@example.com" }),
    );
  });

  it("defaults optional source and note fields to null", async () => {
    const { values } = mockCreateDb({
      existing: [],
      inserted: [INSERTED_ROW],
    });

    await createSuppression(BASE_INPUT);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceProviderId: null,
        sourceEventId: null,
        note: null,
      }),
    );
  });

  it("throws 400 before membership check when required fields are missing", async () => {
    await expect(createSuppression({ ...BASE_INPUT, organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createSuppression({ ...BASE_INPUT, emailAddress: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(
      createSuppression({
        ...BASE_INPUT,
        emailAddress: undefined as unknown as string,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createSuppression({
        ...BASE_INPUT,
        reason: "" as unknown as "bounced",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(createSuppression(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("throws 409 when the address is already suppressed in the org", async () => {
    mockCreateDb({
      existing: [{ id: "sup_existing" }],
      inserted: [],
    });

    await expect(
      createSuppression({
        ...BASE_INPUT,
        emailAddress: " Blocked@Example.com ",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: expect.stringContaining("already suppressed"),
    });
  });

  it("throws 500 when the insert returns no row", async () => {
    mockCreateDb({ existing: [], inserted: [] });

    await expect(createSuppression(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(createSuppression(BASE_INPUT)).rejects.toThrow(
      "Not a member of this organization",
    );
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a suppression.created audit log after insert", async () => {
    await createSuppression(BASE_INPUT);

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "suppression.created",
        targetType: "suppression",
        targetId: "sup_001",
        metadata: { emailAddress: "blocked@example.com", reason: "bounced" },
      }),
    );
  });
});
