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
import { updateEmailSchedule } from "@/actions/email-schedules/update";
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

function createMockDb(
  options: { selects?: unknown[][]; updated?: unknown[]; existingStatus?: string } = {},
) {
  const selects = [...(options.selects ?? [])];
  const set = vi.fn((_updates: Record<string, unknown>) => ({
    where: vi.fn(() => ({
      returning: vi.fn(async () => options.updated ?? []),
    })),
  }));
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => {
            const next = selects.shift();
            if (next) return next;
            return [
              {
                id: SCHEDULE_ID,
                organizationId: ORGANIZATION_ID,
                status: options.existingStatus ?? "active",
                cronExpression: "0 9 * * *",
                timeZone: "UTC",
                recipientProfileId: null,
                aiEnabled: false,
                aiProvider: null,
                aiMode: "disabled",
                aiContextFields: "[]",
                aiInstruction: null,
              },
            ];
          }),
        })),
      })),
    })),
    update: vi.fn(() => ({ set })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, set };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAssertCap.mockResolvedValue(undefined);
  mockedAssertInterval.mockResolvedValue(undefined);
  mockedAssertAutomation.mockResolvedValue(undefined);
});

describe("updateEmailSchedule", () => {
  it("enforces the cap when a paused schedule is activated", async () => {
    createMockDb({ existingStatus: "paused", updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      status: "active",
    });

    expect(mockedAssertCap).toHaveBeenCalledWith(ORGANIZATION_ID);
    expect(mockedAssertInterval).not.toHaveBeenCalled();
  });

  it("does not enforce the cap when the schedule is already active", async () => {
    createMockDb({ existingStatus: "active", updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      status: "active",
    });

    expect(mockedAssertCap).not.toHaveBeenCalled();
  });

  it("re-validates the frequency floor when the cron expression changes", async () => {
    createMockDb({ updated: [{ ...SCHEDULE_ROW, cronExpression: "*/5 * * * *" }] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      cronExpression: "*/5 * * * *",
    });

    expect(mockedAssertInterval).toHaveBeenCalledWith(ORGANIZATION_ID, "*/5 * * * *", "UTC");
  });

  it("re-validates the floor when only the time zone changes", async () => {
    createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      timeZone: "Europe/Paris",
    });

    expect(mockedAssertInterval).toHaveBeenCalledWith(ORGANIZATION_ID, "0 9 * * *", "Europe/Paris");
  });

  it("skips plan checks when the update does not touch the cadence or status", async () => {
    createMockDb({ updated: [{ ...SCHEDULE_ROW, subject: "New subject" }] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    expect(mockedAssertCap).not.toHaveBeenCalled();
    expect(mockedAssertInterval).not.toHaveBeenCalled();
  });

  it("propagates the plan limit error and never updates", async () => {
    const { db } = createMockDb({ updated: [SCHEDULE_ROW] });
    mockedAssertInterval.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows recurring schedules at most every 1440 minutes.",
        "minRecurringIntervalMinutes",
      ),
    );

    await expect(
      updateEmailSchedule({
        id: SCHEDULE_ID,
        organizationId: ORGANIZATION_ID,
        cronExpression: "*/5 * * * *",
      }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED", statusCode: 402 });

    expect(db.update).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown schedule", async () => {
    createMockDb({ selects: [[]] });

    await expect(
      updateEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID, subject: "Hi" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("re-arms the next run when the cadence changes", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      cronExpression: "0 12 * * *",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as { nextRunAt: string };
    expect(updates.nextRunAt).toMatch(/T12:00:00\.000Z$/);
  });

  it("re-arms the next run when a paused schedule is activated", async () => {
    const { set } = createMockDb({ existingStatus: "paused", updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      status: "active",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as { nextRunAt: string };
    expect(new Date(updates.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("stores a real instant for a non-UTC time zone", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      timeZone: "America/New_York",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as { nextRunAt: string };
    // 09:00 in New York is 13:00Z (EDT) or 14:00Z (EST) — never 09:00Z.
    expect(updates.nextRunAt).toMatch(/T1[34]:00:00\.000Z$/);
  });

  it("leaves the next run alone for a content-only update", async () => {
    const { set } = createMockDb({ updated: [{ ...SCHEDULE_ROW, subject: "New subject" }] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates).not.toHaveProperty("nextRunAt");
  });

  it("sanitizes an updated body before storing it", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      htmlBody: "<p>Hi</p><script>alert(1)</script>",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as { htmlBody: string };
    expect(updates.htmlBody).toContain("<p>Hi</p>");
    expect(updates.htmlBody).not.toContain("<script>");
  });

  it("clears optional fields when null is sent", async () => {
    const { set } = createMockDb({
      updated: [{ ...SCHEDULE_ROW, templateId: null, maxRuns: null }],
    });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      templateId: null,
      maxRuns: null,
    });

    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates).toMatchObject({ templateId: null, maxRuns: null });
  });

  it("refuses to clear the subject — every occurrence must carry one", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await expect(
      updateEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID, subject: null }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(set).not.toHaveBeenCalled();
  });

  it("refuses a blank subject so no occurrence can go out empty", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await expect(
      updateEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID, subject: "  " }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(set).not.toHaveBeenCalled();
  });

  it("trims surrounding whitespace from an updated subject", async () => {
    const { set } = createMockDb({ updated: [{ ...SCHEDULE_ROW, subject: "New subject" }] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "  New subject  ",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates.subject).toBe("New subject");
  });

  it("re-validates the merged automation configuration when an AI field changes", async () => {
    const { set } = createMockDb({
      updated: [{ ...SCHEDULE_ROW, aiEnabled: true, aiMode: "ask" }],
    });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      aiEnabled: true,
      aiMode: "ask",
      aiContextFields: ["purpose"],
      recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    });

    expect(mockedAssertAutomation).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      expect.objectContaining({
        aiEnabled: true,
        aiMode: "ask",
        aiContextFields: ["purpose"],
        recipientProfileId: "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
      }),
    );
    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates.aiContextFields).toBe(JSON.stringify(["purpose"]));
  });

  it("keeps the stored AI context when an update does not send it", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    expect(mockedAssertAutomation).not.toHaveBeenCalled();
    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates).not.toHaveProperty("aiContextFields");
  });

  it("keeps a paused schedule paused when only its content changes", async () => {
    const { set } = createMockDb({ existingStatus: "paused", updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    expect(mockedAssertCap).not.toHaveBeenCalled();
    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates).not.toHaveProperty("status");
    expect(updates).not.toHaveProperty("nextRunAt");
  });

  it("does not reset flags or metadata the update did not send", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    const updates = set.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(updates).not.toHaveProperty("isTest");
    expect(updates).not.toHaveProperty("metadata");
    expect(updates).not.toHaveProperty("aiEnabled");
    expect(updates).not.toHaveProperty("aiMode");
  });

  it("refuses the update when the merged automation configuration is unusable", async () => {
    const { db } = createMockDb({ updated: [SCHEDULE_ROW] });
    mockedAssertAutomation.mockRejectedValue(
      new ActionError("An AI-enabled schedule needs a recipient profile.", "VALIDATION_ERROR", 400),
    );

    await expect(
      updateEmailSchedule({
        id: SCHEDULE_ID,
        organizationId: ORGANIZATION_ID,
        aiEnabled: true,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.update).not.toHaveBeenCalled();
  });

  it("allows an update that leaves the automation fields untouched", async () => {
    const { set } = createMockDb({ updated: [SCHEDULE_ROW] });

    await updateEmailSchedule({
      id: SCHEDULE_ID,
      organizationId: ORGANIZATION_ID,
      subject: "New subject",
    });

    expect(set).toHaveBeenCalledTimes(1);
  });
});
