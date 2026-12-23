import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  getSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/services/db", () => ({ createAuditLogInternal: vi.fn() }));
vi.mock("@/lib/recurring-limits", () => ({
  assertActiveRecurringScheduleCap: vi.fn(),
  assertRecurringInterval: vi.fn(),
}));
vi.mock("@/actions/email-schedules/automation", () => ({
  assertAutomationConfigurable: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";
import { assertAutomationConfigurable } from "@/actions/email-schedules/automation";
import { createEmailSchedule } from "@/actions/email-schedules/create";
import { ActionError } from "@/actions/_lib";
import { PlanLimitError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertCap = vi.mocked(assertActiveRecurringScheduleCap);
const mockedAssertInterval = vi.mocked(assertRecurringInterval);
const mockedAssertAutomation = vi.mocked(assertAutomationConfigurable);

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const SCHEDULE_ID = "sched_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membership(role = "admin"): Membership {
  return {
    role,
    userId: "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    user: { name: "E2E Admin" },
  } as unknown as Membership;
}

const SCHEDULE_ROW = {
  id: SCHEDULE_ID,
  organizationId: ORGANIZATION_ID,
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

const BASE_INPUT = {
  organizationId: ORGANIZATION_ID,
  name: "Daily digest",
  cronExpression: "0 9 * * *",
  timeZone: "UTC",
  fromAddress: "sender@acme.dev",
  toAddresses: ["recipient@example.com"],
  subject: "Daily digest",
  htmlBody: "<p>Digest</p>",
};

function createMockDb(options: { existing?: unknown[]; inserted?: unknown[] } = {}) {
  const values = vi.fn((_row: Record<string, unknown>) => ({
    returning: vi.fn(async () => options.inserted ?? []),
  }));
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => options.existing ?? []),
        })),
      })),
    })),
    insert: vi.fn(() => ({ values })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, values };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAssertCap.mockResolvedValue(undefined);
  mockedAssertInterval.mockResolvedValue(undefined);
  mockedAssertAutomation.mockResolvedValue(undefined);
});

describe("createEmailSchedule", () => {
  it("enforces the active-schedule cap and the frequency floor before inserting", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    const result = await createEmailSchedule(BASE_INPUT);

    expect(mockedAssertCap).toHaveBeenCalledWith(ORGANIZATION_ID);
    expect(mockedAssertInterval).toHaveBeenCalledWith(ORGANIZATION_ID, "0 9 * * *", "UTC");
    expect(values).toHaveBeenCalledTimes(1);
    expect(result.id).toBe(SCHEDULE_ID);
    expect(result.toAddresses).toEqual(["recipient@example.com"]);
  });

  it("skips the cap check when the schedule is created paused", async () => {
    createMockDb({ inserted: [{ ...SCHEDULE_ROW, status: "paused" }] });

    await createEmailSchedule({ ...BASE_INPUT, status: "paused" });

    expect(mockedAssertCap).not.toHaveBeenCalled();
    expect(mockedAssertInterval).toHaveBeenCalledTimes(1);
  });

  it("propagates a plan limit error and never inserts", async () => {
    const { db } = createMockDb();
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 1 active recurring schedules.",
        "maxActiveRecurringSchedules",
      ),
    );

    await expect(createEmailSchedule(BASE_INPUT)).rejects.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      statusCode: 402,
    });

    expect(db.insert).not.toHaveBeenCalled();
  });

  it("rejects a duplicate name before checking plan limits", async () => {
    createMockDb({ existing: [{ id: "sched_existing" }] });

    await expect(createEmailSchedule(BASE_INPUT)).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
    });

    expect(mockedAssertCap).not.toHaveBeenCalled();
  });

  it("rejects a non-admin member", async () => {
    createMockDb({ inserted: [SCHEDULE_ROW] });
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(createEmailSchedule(BASE_INPUT)).rejects.toMatchObject({
      code: "FORBIDDEN",
      statusCode: 403,
    });

    expect(mockedAssertCap).not.toHaveBeenCalled();
  });

  it("stamps the first run instant when the schedule starts active", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await createEmailSchedule(BASE_INPUT);

    const inserted = values.mock.calls[0]?.[0] as unknown as { nextRunAt: string };
    expect(inserted.nextRunAt).toMatch(/^\d{4}-\d{2}-\d{2}T09:00:00\.000Z$/);
    expect(new Date(inserted.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("leaves nextRunAt empty when the schedule is created paused", async () => {
    const { values } = createMockDb({ inserted: [{ ...SCHEDULE_ROW, status: "paused" }] });

    await createEmailSchedule({ ...BASE_INPUT, status: "paused" });

    const inserted = values.mock.calls[0]?.[0] as unknown as { nextRunAt: string | null };
    expect(inserted.nextRunAt).toBeNull();
  });

  it("rejects an active schedule whose expression can never fire", async () => {
    const { db } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await expect(
      createEmailSchedule({ ...BASE_INPUT, cronExpression: "0 0 30 2 *" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.insert).not.toHaveBeenCalled();
  });

  it("sanitizes the stored body at the write boundary", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await createEmailSchedule({
      ...BASE_INPUT,
      htmlBody: '<p>Hello</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>',
    });

    const inserted = values.mock.calls[0]?.[0] as unknown as { htmlBody: string };
    expect(inserted.htmlBody).toContain("<p>Hello</p>");
    expect(inserted.htmlBody).not.toContain("<script>");
    expect(inserted.htmlBody).not.toContain("javascript:");
  });

  it("validates the automation configuration before inserting", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await createEmailSchedule(BASE_INPUT);

    expect(mockedAssertAutomation).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      expect.objectContaining({ aiEnabled: false, aiMode: "disabled" }),
    );
    expect(values).toHaveBeenCalledTimes(1);
  });

  it("stores the AI automation configuration the user approved", async () => {
    const { values } = createMockDb({
      inserted: [
        {
          ...SCHEDULE_ROW,
          aiEnabled: true,
          aiMode: "ask",
          aiContextFields: JSON.stringify(["purpose", "tone"]),
          aiInstruction: "Keep it short.",
          recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
        },
      ],
    });

    const result = await createEmailSchedule({
      ...BASE_INPUT,
      aiEnabled: true,
      aiMode: "ask",
      aiContextFields: ["purpose", "tone"],
      aiInstruction: "Keep it short.",
      recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    });

    const inserted = values.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(inserted).toMatchObject({
      aiEnabled: true,
      aiMode: "ask",
      aiContextFields: JSON.stringify(["purpose", "tone"]),
      aiInstruction: "Keep it short.",
      recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    });
    expect(result.aiContextFields).toEqual(["purpose", "tone"]);
  });

  it("refuses to insert when the automation configuration is unusable", async () => {
    const { db } = createMockDb({ inserted: [SCHEDULE_ROW] });
    mockedAssertAutomation.mockRejectedValue(
      new ActionError("AI assistance is disabled for this organization.", "VALIDATION_ERROR", 400),
    );

    await expect(
      createEmailSchedule({
        ...BASE_INPUT,
        aiEnabled: true,
        aiMode: "ask",
        aiContextFields: ["purpose"],
        recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.insert).not.toHaveBeenCalled();
  });

  it("accepts a schedule with the inert automation defaults", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await createEmailSchedule({
      ...BASE_INPUT,
      aiEnabled: false,
      aiMode: "disabled",
    });

    expect(values).toHaveBeenCalledTimes(1);
  });

  it("rejects a schedule without a subject instead of storing a subject-less occurrence", async () => {
    const { db } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await expect(
      createEmailSchedule({ ...BASE_INPUT, subject: undefined as unknown as string }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.insert).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only subject instead of sending an empty subject", async () => {
    const { db } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await expect(createEmailSchedule({ ...BASE_INPUT, subject: "   " })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });

    expect(db.insert).not.toHaveBeenCalled();
  });

  it("trims surrounding whitespace from the stored subject", async () => {
    const { values } = createMockDb({ inserted: [SCHEDULE_ROW] });

    await createEmailSchedule({ ...BASE_INPUT, subject: "  Daily digest  " });

    const inserted = values.mock.calls[0]?.[0] as unknown as { subject: string };
    expect(inserted.subject).toBe("Daily digest");
  });
});
