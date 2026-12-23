import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getEmailSchedule, listEmailSchedules } from "@/actions/email-schedules/get";
import { AuthorizationError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ORG_ID = "org_001";
const SCHEDULE_ID = "sched_001";

function membership(): Membership {
  return { role: "owner", userId: "user_1" } as unknown as Membership;
}

const SCHEDULE_ROW = {
  id: SCHEDULE_ID,
  organizationId: ORG_ID,
  name: "Daily digest",
  description: null,
  cronExpression: "0 9 * * *",
  timeZone: "UTC",
  fromAddress: "sender@acme.dev",
  toAddresses: JSON.stringify(["recipient@example.com"]),
  subject: "Daily digest",
  htmlBody: "<p>Digest</p>",
  textBody: null,
  replyToAddress: null,
  tag: null,
  templateId: null,
  emailProviderId: null,
  recipientProfileId: null,
  aiEnabled: false,
  aiProvider: null,
  aiMode: "disabled",
  aiContextFields: "[]",
  aiInstruction: null,
  status: "active",
  nextRunAt: "2026-11-03T09:00:00.000Z",
  lastRunAt: null,
  lastRunStatus: null,
  lastRunError: null,
  runCount: 0,
  maxRuns: null,
  isTest: false,
  metadata: "{}",
  createdAt: "2026-11-02T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
};

function mockSelectDb(rows: unknown[]) {
  const limit = vi.fn(async () => rows);
  const offset = vi.fn(async () => rows);
  const orderBy = vi.fn(() => ({ limit: vi.fn(() => ({ offset })) }));
  const where = vi.fn(() => ({ limit, orderBy }));
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({ where })),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, where, limit, orderBy, offset };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
});

describe("getEmailSchedule", () => {
  it("validates required identifiers before authorizing or reading", async () => {
    const { db } = mockSelectDb([]);
    await expect(getEmailSchedule({ id: "", organizationId: ORG_ID })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "id is required",
    });
    await expect(getEmailSchedule({ id: SCHEDULE_ID, organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "organizationId is required",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("returns the serialized schedule scoped to the organization", async () => {
    mockSelectDb([SCHEDULE_ROW]);

    const result = await getEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID });

    expect(mockedVerifyMembership).toHaveBeenCalledWith(ORG_ID);
    expect(result).toMatchObject({
      id: SCHEDULE_ID,
      organizationId: ORG_ID,
      name: "Daily digest",
      toAddresses: ["recipient@example.com"],
      status: "active",
      metadata: {},
    });
    expect(Array.isArray(result.toAddresses)).toBe(true);
  });

  it("returns 404 when the organization is not visible to the caller", async () => {
    mockSelectDb([]);
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(
      getEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });

  it("returns 404 when the schedule is missing or belongs to another organization", async () => {
    mockSelectDb([]);

    await expect(
      getEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });
});

describe("listEmailSchedules", () => {
  it("requires an organization id", async () => {
    await expect(listEmailSchedules({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "organizationId is required",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("lists schedules scoped to the organization with default paging", async () => {
    const { orderBy, offset } = mockSelectDb([SCHEDULE_ROW]);

    const result = await listEmailSchedules({ organizationId: ORG_ID });

    expect(mockedVerifyMembership).toHaveBeenCalledWith(ORG_ID);
    expect(orderBy).toHaveBeenCalledTimes(1);
    expect(offset).toHaveBeenCalledWith(0);
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe(SCHEDULE_ID);
  });

  it("applies an explicit status filter", async () => {
    const { orderBy } = mockSelectDb([]);

    const result = await listEmailSchedules({
      organizationId: ORG_ID,
      status: "paused",
      limit: 10,
      offset: 20,
    });

    expect(orderBy).toHaveBeenCalledTimes(1);
    expect(result).toEqual([]);
  });

  it("propagates membership failures", async () => {
    mockSelectDb([]);
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(listEmailSchedules({ organizationId: ORG_ID })).rejects.toThrow();
  });
});
