import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  getLogRetentionCutoff: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getLogRetentionCutoff } from "@/lib/plan-limits";
import { getEmailMessage, listEmailMessages } from "@/actions/email-messages/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRetention = vi.mocked(getLogRetentionCutoff);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const MESSAGE_ROW = {
  id: "msg_001",
  organizationId: "org_001",
  apiKeyId: null,
  idempotencyKey: "idem_1",
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: '["a@example.com"]',
  subject: "Hello",
  htmlBody: null,
  textBody: "hi",
  tag: "welcome",
  status: "delivered",
  scheduledAt: null,
  isTest: 0,
  finalProviderId: "ep_001",
  attemptCount: 1,
  totalCostMicros: "400",
  metadata: '{"campaign":"welcome"}',
  createdAt: "2026-09-20T04:00:00.000Z",
  completedAt: "2026-09-20T04:00:05.000Z",
};

const SECOND_ROW = {
  ...MESSAGE_ROW,
  id: "msg_002",
  status: "failed",
};

function mockLimitDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const limit = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
  } as unknown as ReturnType<typeof getDb>);
  return limit;
}

function mockTerminalOrderByDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const orderBy = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy,
  } as unknown as ReturnType<typeof getDb>);
  return orderBy;
}

function mockPagedDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const offset = vi.fn().mockResolvedValue(rows);
  const limit = vi.fn().mockReturnValue({ offset });
  const orderBy = vi.fn().mockReturnValue({ limit });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy,
  } as unknown as ReturnType<typeof getDb>);
  return offset;
}

function mockOrgListDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const limit = vi.fn().mockResolvedValue(rows);
  const orderBy = vi.fn().mockReturnValue({ limit });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy,
  } as unknown as ReturnType<typeof getDb>);
  return limit;
}

describe("getEmailMessage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockedRetention.mockResolvedValue(null);
    mockLimitDb([]);
  });

  it("returns a single message with parsed recipients and metadata", async () => {
    mockLimitDb([MESSAGE_ROW]);

    const result = await getEmailMessage({ id: "msg_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRetention).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "msg_001",
      toAddresses: ["a@example.com"],
      metadata: { campaign: "welcome" },
      status: "delivered",
    });
    expect(Array.isArray(result)).toBe(false);
  });

  it("throws 404 when the message does not exist", async () => {
    mockLimitDb([]);

    await expect(getEmailMessage({ id: "msg_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("hides messages older than the plan's retention cutoff behind a 404", async () => {
    mockLimitDb([MESSAGE_ROW]);
    mockedRetention.mockResolvedValue("2026-09-21T00:00:00.000Z");

    await expect(getEmailMessage({ id: "msg_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedRetention).toHaveBeenCalledWith("org_001");
  });

  it("returns messages created after the retention cutoff", async () => {
    mockLimitDb([MESSAGE_ROW]);
    mockedRetention.mockResolvedValue("2026-09-19T00:00:00.000Z");

    const result = await getEmailMessage({ id: "msg_001" });

    expect(result).toMatchObject({ id: "msg_001" });
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getEmailMessage({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns the org's message list parsed and ordered", async () => {
    const limit = mockOrgListDb([SECOND_ROW, MESSAGE_ROW]);

    const result = await getEmailMessage({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRetention).toHaveBeenCalledWith("org_001");
    expect(limit).toHaveBeenCalledWith(100);
    expect(result).toEqual([
      expect.objectContaining({
        id: "msg_002",
        status: "failed",
        toAddresses: ["a@example.com"],
        metadata: { campaign: "welcome" },
      }),
      expect.objectContaining({ id: "msg_001" }),
    ]);
  });

  it("filters the org's message list by the retention cutoff", async () => {
    mockOrgListDb([MESSAGE_ROW]);
    mockedRetention.mockResolvedValue("2026-09-19T00:00:00.000Z");

    const result = await getEmailMessage({ organizationId: "org_001" });

    expect(result).toHaveLength(1);
  });

  it("propagates membership failures", async () => {
    mockLimitDb([MESSAGE_ROW]);
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getEmailMessage({ id: "msg_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});

describe("listEmailMessages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockedRetention.mockResolvedValue(null);
  });

  it("returns filtered messages with parsed JSON fields", async () => {
    const offset = mockPagedDb([MESSAGE_ROW]);

    const result = await listEmailMessages({
      organizationId: "org_001",
      status: "delivered",
      tag: "welcome",
      limit: 25,
      offset: 50,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRetention).toHaveBeenCalledWith("org_001");
    expect(offset).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "msg_001",
      toAddresses: ["a@example.com"],
      metadata: { campaign: "welcome" },
    });
  });

  it("applies the retention cutoff condition when the plan has one", async () => {
    mockPagedDb([MESSAGE_ROW]);
    mockedRetention.mockResolvedValue("2026-09-19T00:00:00.000Z");

    const result = await listEmailMessages({ organizationId: "org_001" });

    expect(mockedRetention).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(1);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(listEmailMessages({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });
});
