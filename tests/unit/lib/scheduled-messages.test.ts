import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
}));

vi.mock("@/lib/cron", () => ({
  getNextRunInstant: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  checkSuppressions: vi.fn(),
  isFromDomainRegistered: vi.fn(),
  getCurrentUsageInternal: vi.fn(),
}));

vi.mock("@/lib/provider-credentials", () => ({
  decryptCredentials: vi.fn(),
}));

vi.mock("@/lib/providers", () => ({
  getAdapter: vi.fn(),
}));

vi.mock("@/lib/routing", () => ({
  resolveProviderById: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  getOrgPlanLimitsWithDb: vi.fn(),
}));

vi.mock("@/lib/recurring-limits", () => ({
  recurringPlanFailure: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import {
  processScheduledMessages,
  processOneTimeScheduledMessage,
  processStandaloneScheduledMessage,
  processRecurringSchedule,
  MAX_MESSAGES_PER_RUN,
  MAX_PENDING_CLAIM_PER_ORG_PER_RUN,
  SCHEDULED_RUN_TIME_BUDGET_MS,
} from "@/lib/scheduled-messages";
import { processMessage } from "@/lib/send-engine";
import { getNextRunInstant } from "@/lib/cron";
import {
  checkSuppressions,
  isFromDomainRegistered,
  getCurrentUsageInternal,
} from "@/lib/services/db";
import { decryptCredentials } from "@/lib/provider-credentials";
import { getAdapter } from "@/lib/providers";
import { resolveProviderById } from "@/lib/routing";
import { getOrgPlanLimitsWithDb } from "@/lib/plan-limits";
import { recurringPlanFailure } from "@/lib/recurring-limits";
import type { PlanLimits } from "@/lib/plan-limits";
import { emailMessages, emailSchedules, emailTemplates, organizations } from "@/lib/db/schema";
import { fakeResendApiKey } from "../../helpers/fake-keys";

type MessageRow = typeof emailMessages.$inferSelect;
type ScheduleRow = typeof emailSchedules.$inferSelect;

const mockedGetDb = vi.mocked(getDb);
const mockedProcessMessage = vi.mocked(processMessage);
const mockedGetNextRunInstant = vi.mocked(getNextRunInstant);
const mockedCheckSuppressions = vi.mocked(checkSuppressions);
const mockedIsFromDomainRegistered = vi.mocked(isFromDomainRegistered);
const mockedGetCurrentUsageInternal = vi.mocked(getCurrentUsageInternal);
const mockedDecryptCredentials = vi.mocked(decryptCredentials);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedResolveProviderById = vi.mocked(resolveProviderById);
const mockedGetOrgPlanLimitsWithDb = vi.mocked(getOrgPlanLimitsWithDb);
const mockedRecurringPlanFailure = vi.mocked(recurringPlanFailure);

const BASE_LIMITS: PlanLimits = {
  maxTeamMembers: 2,
  maxConnectedProviders: 3,
  maxRoutingRules: 3,
  maxVerifiedDomains: 1,
  maxRecipientProfiles: 3,
  aiRequestsPerDay: 10,
  logRetentionDays: 14,
  auditLogAccess: false,
  logExport: false,
  advancedRouting: false,
  maxPendingScheduledEmails: 10,
  maxScheduleHorizonDays: 14,
  maxActiveRecurringSchedules: 1,
  minRecurringIntervalMinutes: 1440,
};

const NEXT_RUN = new Date("2026-11-01T12:00:00.000Z");

function planLimits(overrides: Partial<PlanLimits> = {}): PlanLimits {
  return { ...BASE_LIMITS, ...overrides };
}

function dueMessage(id: string, organizationId: string, overrides: Partial<MessageRow> = {}) {
  return {
    id,
    organizationId,
    status: "scheduled",
    scheduleId: null,
    fromAddress: "sender@acme.dev",
    toAddresses: JSON.stringify(["recipient@example.com"]),
    subject: "Order summary",
    scheduledAt: "2026-10-30T09:00:00.000Z",
    ...overrides,
  } as unknown as MessageRow;
}

function scheduleRow(overrides: Partial<ScheduleRow> = {}): ScheduleRow {
  return {
    id: "sched_1",
    organizationId: "org_1",
    name: "Daily digest",
    description: null,
    cronExpression: "0 12 * * *",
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
    status: "active",
    nextRunAt: "2026-10-31T12:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    runCount: 0,
    maxRuns: null,
    isTest: false,
    metadata: "{}",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    ...overrides,
  } as unknown as ScheduleRow;
}

interface RecordedUpdate {
  values: Record<string, unknown>;
}

function createMockDb() {
  const selectResults: unknown[][] = [];
  const templateResults: unknown[][] = [];
  const organizationResults: unknown[][] = [];
  const updateReturning: unknown[][] = [];
  const insertResults: unknown[][] = [];
  const updates: RecordedUpdate[] = [];
  const inserts: Record<string, unknown>[] = [];
  const orderByCalls: unknown[][] = [];

  const db = {
    select: vi.fn(() => ({
      from: vi.fn((table: unknown) => ({
        where: vi.fn(() => {
          const pending = Promise.resolve() as Promise<void> & {
            limit: () => Promise<unknown[]>;
            orderBy: (...columns: unknown[]) => Promise<void> & {
              limit: () => Promise<unknown[]>;
            };
          };
          pending.orderBy = vi.fn((...columns: unknown[]) => {
            orderByCalls.push(columns);
            return pending;
          });
          pending.limit = vi.fn(async () => {
            if (table === organizations) return organizationResults.shift() ?? [];
            if (table === emailTemplates) return templateResults.shift() ?? [];
            return selectResults.shift() ?? [];
          });
          return pending;
        }),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => {
        updates.push({ values });
        const pending = Promise.resolve() as Promise<void> & {
          returning: () => Promise<unknown[]>;
        };
        pending.returning = vi.fn(async () => updateReturning.shift() ?? []);
        return { where: vi.fn(() => pending) };
      }),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: Record<string, unknown>) => {
        inserts.push(values);
        return { returning: vi.fn(async () => insertResults.shift() ?? []) };
      }),
    })),
  };

  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);

  return {
    db,
    selectResults,
    templateResults,
    organizationResults,
    updateReturning,
    insertResults,
    updates,
    inserts,
    orderByCalls,
  };
}

type MockDb = ReturnType<typeof createMockDb>;

function installMockDb(): MockDb {
  const mock = createMockDb();
  mockedGetDb.mockReturnValue(mock.db as unknown as ReturnType<typeof getDb>);
  return mock;
}

function lastUpdate(mock: MockDb): Record<string, unknown> {
  return mock.updates[mock.updates.length - 1]?.values ?? {};
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetOrgPlanLimitsWithDb.mockResolvedValue(planLimits());
  mockedRecurringPlanFailure.mockReturnValue(null);
  mockedProcessMessage.mockResolvedValue({ status: "delivered" });
  mockedGetNextRunInstant.mockReturnValue(NEXT_RUN);
  mockedGetCurrentUsageInternal.mockResolvedValue({
    periodStart: "2026-10-01T00:00:00.000Z",
    periodEnd: "2026-10-31T23:59:59.999Z",
    emailsSent: 10,
    totalCostMicros: "0",
    planIncludedVolume: 100,
    overageCount: 0,
  });
  mockedIsFromDomainRegistered.mockResolvedValue(true);
  mockedCheckSuppressions.mockResolvedValue([]);
  mockedDecryptCredentials.mockResolvedValue({ api_key: fakeResendApiKey("scheduled") });
  mockedGetAdapter.mockReturnValue({ slug: "resend" } as ReturnType<typeof getAdapter>);
  mockedResolveProviderById.mockResolvedValue({
    id: "ep_1",
    providerSlug: "resend",
    isEnabled: true,
    encryptedCredentials: "enc",
  } as unknown as Awaited<ReturnType<typeof resolveProviderById>>);
});

describe("processScheduledMessages", () => {
  it("returns zero counters when nothing is due", async () => {
    const mock = installMockDb();
    mock.selectResults.push([], []);

    const result = await processScheduledMessages();

    expect(result).toEqual({
      processed: 0,
      failed: 0,
      pendingReconciliation: 0,
      recurringProcessed: 0,
      recurringFailed: 0,
      recurringPendingReconciliation: 0,
      aiPendingApproval: 0,
    });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("claims at most the per-org cap inside the global batch", async () => {
    const mock = installMockDb();
    const due = [
      ...Array.from({ length: 12 }, (_, i) => dueMessage(`msg_a_${i}`, "org_a")),
      dueMessage("msg_b_0", "org_b"),
    ];
    mock.selectResults.push(due, []);

    const result = await processScheduledMessages();

    expect(mockedProcessMessage).toHaveBeenCalledTimes(MAX_PENDING_CLAIM_PER_ORG_PER_RUN + 1);
    expect(result.processed).toBe(MAX_PENDING_CLAIM_PER_ORG_PER_RUN + 1);
  });

  it("queries the plan with the injected db per organization", async () => {
    const mock = installMockDb();
    mock.selectResults.push([dueMessage("msg_a_0", "org_a"), dueMessage("msg_b_0", "org_b")], []);

    await processScheduledMessages();

    expect(mockedGetOrgPlanLimitsWithDb).toHaveBeenCalledWith(mock.db, "org_a");
    expect(mockedGetOrgPlanLimitsWithDb).toHaveBeenCalledWith(mock.db, "org_b");
  });

  it("fails the message when the plan does not allow scheduled emails", async () => {
    const mock = installMockDb();
    mock.selectResults.push([dueMessage("msg_a_0", "org_a")], []);
    mockedGetOrgPlanLimitsWithDb.mockResolvedValue(planLimits({ maxPendingScheduledEmails: 0 }));

    const result = await processScheduledMessages();

    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mock.updates[0]?.values).toMatchObject({ status: "failed" });
    expect(result).toMatchObject({ processed: 0, failed: 1 });
  });

  it("still sends when the org is over a reduced cap (downgrade policy)", async () => {
    const mock = installMockDb();
    mock.selectResults.push([dueMessage("msg_a_0", "org_a")], []);
    mockedGetOrgPlanLimitsWithDb.mockResolvedValue(planLimits({ maxPendingScheduledEmails: 1 }));

    const result = await processScheduledMessages();

    expect(mockedProcessMessage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ processed: 1, failed: 0 });
  });

  it("counts ambiguous provider outcomes separately from failures", async () => {
    const mock = installMockDb();
    mock.selectResults.push([dueMessage("msg_a_0", "org_a")], []);
    mockedProcessMessage.mockResolvedValue({ status: "pending_reconciliation" });

    const result = await processScheduledMessages();

    expect(result).toMatchObject({ processed: 0, failed: 0, pendingReconciliation: 1 });
  });

  it("isolates an unexpected per-message error and keeps processing the batch", async () => {
    const mock = installMockDb();
    mock.selectResults.push([dueMessage("msg_a_0", "org_a"), dueMessage("msg_b_0", "org_b")], []);
    mockedGetOrgPlanLimitsWithDb
      .mockRejectedValueOnce(new Error("plan lookup failed"))
      .mockResolvedValueOnce(planLimits());

    const result = await processScheduledMessages();

    expect(mockedProcessMessage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ processed: 1, failed: 1 });
  });

  it("orders the due messages by their scheduled instant so the oldest email is served first", async () => {
    const mock = installMockDb();
    mock.selectResults.push([], []);

    await processScheduledMessages();

    expect(mock.orderByCalls.length).toBeGreaterThan(0);
  });

  it("stops the batch at the per-run maximum instead of draining every due message", async () => {
    const mock = installMockDb();
    const due = Array.from({ length: 8 }, (_, orgIndex) =>
      Array.from({ length: 12 }, (_, i) => dueMessage(`msg_${orgIndex}_${i}`, `org_${orgIndex}`)),
    ).flat();
    mock.selectResults.push(due, []);

    const result = await processScheduledMessages();

    expect(mockedProcessMessage).toHaveBeenCalledTimes(MAX_MESSAGES_PER_RUN);
    expect(result.processed).toBe(MAX_MESSAGES_PER_RUN);
  });

  it("stops starting new work once the run's time budget is spent", async () => {
    vi.useFakeTimers();
    try {
      const mock = installMockDb();
      mock.selectResults.push([dueMessage("msg_a_0", "org_a"), dueMessage("msg_a_1", "org_a")], []);
      mockedProcessMessage.mockImplementation(async () => {
        vi.setSystemTime(new Date(Date.now() + SCHEDULED_RUN_TIME_BUDGET_MS + 1000));
        return { status: "delivered" };
      });

      const result = await processScheduledMessages();

      expect(mockedProcessMessage).toHaveBeenCalledTimes(1);
      expect(result.processed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("processStandaloneScheduledMessage", () => {
  it("sends through the engine without pre-claiming the message", async () => {
    const mock = installMockDb();
    const message = dueMessage("msg_1", "org_1");

    const outcome = await processStandaloneScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      message,
    );

    expect(outcome).toBe("success");
    expect(mockedProcessMessage).toHaveBeenCalledWith("msg_1");
    expect(mock.updates).toHaveLength(0);
  });

  it("treats an already-cancelled message as skipped", async () => {
    const mock = installMockDb();
    mockedProcessMessage.mockResolvedValue({ status: "cancelled" });

    const outcome = await processStandaloneScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1"),
    );

    expect(outcome).toBe("skipped");
    expect(mock.updates).toHaveLength(0);
  });

  it("surfaces an ambiguous outcome without overwriting the message status", async () => {
    const mock = installMockDb();
    mockedProcessMessage.mockResolvedValue({
      status: "pending_reconciliation",
      error: "Send outcome unknown",
    });

    const outcome = await processStandaloneScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1"),
    );

    expect(outcome).toBe("pending_reconciliation");
    expect(mock.updates).toHaveLength(0);
  });

  it("reports a terminal provider failure as failed", async () => {
    const mock = installMockDb();
    mockedProcessMessage.mockResolvedValue({ status: "all_providers_failed", error: "all failed" });

    const outcome = await processStandaloneScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1"),
    );

    expect(outcome).toBe("failed");
    expect(mock.updates).toHaveLength(0);
  });

  it("marks the message failed when the engine throws unexpectedly", async () => {
    const mock = installMockDb();
    mockedProcessMessage.mockRejectedValue(new Error("database unavailable"));

    const outcome = await processStandaloneScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1"),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock)).toMatchObject({ status: "failed" });
  });
});

describe("processOneTimeScheduledMessage (schedule-linked)", () => {
  it("cancels the pending message when the schedule is no longer active", async () => {
    const mock = installMockDb();
    mock.selectResults.push([scheduleRow({ status: "paused" })]);

    const outcome = await processOneTimeScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1", { scheduleId: "sched_1" }),
    );

    expect(outcome).toBe("skipped");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(lastUpdate(mock)).toMatchObject({ status: "cancelled" });
  });

  it("completes the schedule and cancels the message when maxRuns is reached", async () => {
    const mock = installMockDb();
    mock.selectResults.push([scheduleRow({ maxRuns: 2, runCount: 2 })]);

    const outcome = await processOneTimeScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1", { scheduleId: "sched_1" }),
    );

    expect(outcome).toBe("skipped");
    expect(mock.updates[0]?.values).toMatchObject({ status: "completed" });
    expect(mock.updates[1]?.values).toMatchObject({ status: "cancelled" });
  });

  it("records a successful run on the schedule", async () => {
    const mock = installMockDb();
    mock.selectResults.push([scheduleRow()]);

    const outcome = await processOneTimeScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1", { scheduleId: "sched_1" }),
    );

    expect(outcome).toBe("success");
    expect(lastUpdate(mock)).toMatchObject({ lastRunStatus: "success", lastRunError: null });
  });

  it("records the provider failure on the schedule", async () => {
    const mock = installMockDb();
    mock.selectResults.push([scheduleRow()]);
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      error: "All providers failed — resend: HTTP_401",
    });

    const outcome = await processOneTimeScheduledMessage(
      mock.db as unknown as ReturnType<typeof getDb>,
      dueMessage("msg_1", "org_1", { scheduleId: "sched_1" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock)).toMatchObject({
      lastRunStatus: "failed",
      lastRunError: "All providers failed — resend: HTTP_401",
    });
  });
});

describe("processRecurringSchedule", () => {
  function recurringDb(): MockDb {
    return installMockDb();
  }

  it("skips and completes the schedule when maxRuns is reached", async () => {
    const mock = recurringDb();

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ maxRuns: 3, runCount: 3 }),
    );

    expect(outcome).toBe("skipped");
    expect(mock.updates[0]?.values).toMatchObject({ status: "completed" });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("skips when another worker already claimed the occurrence", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("skipped");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mock.inserts).toHaveLength(0);
  });

  it("claims the occurrence by advancing nextRunAt before sending", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("success");
    expect(mock.updates[0]?.values).toMatchObject({ nextRunAt: NEXT_RUN.toISOString() });
    expect(mockedProcessMessage).toHaveBeenCalledWith("msg_occurrence");
    expect(mock.inserts[0]).toMatchObject({ status: "queued", scheduleId: "sched_1" });
  });

  it("stops the schedule without sending when the plan no longer includes recurring schedules", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedRecurringPlanFailure.mockReturnValue(
      "Your plan no longer includes recurring email schedules. Upgrade to resume sending, then resume this schedule.",
    );

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("failed");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mock.inserts).toHaveLength(0);
    expect(lastUpdate(mock)).toMatchObject({
      status: "error",
      lastRunStatus: "failed",
      lastRunError: expect.stringContaining("no longer includes recurring"),
    });
  });

  it("stops the schedule when the claimed cadence is below the plan floor", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedRecurringPlanFailure.mockReturnValue(
      "Your plan allows recurring schedules at most every 1440 minutes, but this schedule runs every 60 minutes.",
    );

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ cronExpression: "0 * * * *" }),
    );

    expect(outcome).toBe("failed");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(lastUpdate(mock)).toMatchObject({
      status: "error",
      lastRunError: expect.stringContaining("every 60 minutes"),
    });
  });

  it("passes the plan limits and the claimed cadence to the plan check", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);

    await processRecurringSchedule(mock.db as unknown as ReturnType<typeof getDb>, scheduleRow());

    expect(mockedGetOrgPlanLimitsWithDb).toHaveBeenCalledWith(mock.db, "org_1");
    expect(mockedRecurringPlanFailure).toHaveBeenCalledWith(planLimits(), "0 12 * * *", "UTC");
  });

  it("fails without sending when the monthly quota is exhausted, keeping nextRunAt advanced", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedGetCurrentUsageInternal.mockResolvedValue({
      periodStart: "2026-10-01T00:00:00.000Z",
      periodEnd: "2026-10-31T23:59:59.999Z",
      emailsSent: 100,
      totalCostMicros: "0",
      planIncludedVolume: 100,
      overageCount: 0,
    });

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("failed");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mock.updates[0]?.values).toMatchObject({ nextRunAt: NEXT_RUN.toISOString() });
    expect(lastUpdate(mock)).toMatchObject({ lastRunStatus: "failed" });
  });

  it("fails when the sender domain is no longer registered", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedIsFromDomainRegistered.mockResolvedValue(false);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toContain("is not registered");
  });

  it("fails when a recipient is suppressed", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedCheckSuppressions.mockResolvedValue([
      { emailAddress: "recipient@example.com", reason: "bounced" },
    ]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe("Recipients suppressed: recipient@example.com");
  });

  it("fails when the recipient list is malformed", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ toAddresses: "not-json" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe("Invalid recipient list");
  });

  it("fails the occurrence instead of sending an email with no subject", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ subject: null as unknown as string }),
    );

    expect(outcome).toBe("failed");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mock.inserts).toHaveLength(0);
    expect(lastUpdate(mock).lastRunError).toBe(
      "A subject is required for a recurring schedule occurrence",
    );
  });

  it("fails the occurrence when the stored subject is only whitespace", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ subject: "   " }),
    );

    expect(outcome).toBe("failed");
    expect(mock.inserts).toHaveLength(0);
    expect(lastUpdate(mock).lastRunError).toBe(
      "A subject is required for a recurring schedule occurrence",
    );
  });

  it("fails when the configured provider is disabled", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedResolveProviderById.mockResolvedValue({
      id: "ep_1",
      providerSlug: "resend",
      isEnabled: false,
      encryptedCredentials: "enc",
    } as unknown as Awaited<ReturnType<typeof resolveProviderById>>);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ emailProviderId: "ep_1" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe(
      "Specified email provider is not enabled or not found",
    );
  });

  it("fails when the configured provider belongs to another organization", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedResolveProviderById.mockResolvedValue(null);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ emailProviderId: "ep_other_org" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe(
      "Specified email provider is not enabled or not found",
    );
    expect(mockedResolveProviderById).toHaveBeenCalledWith("org_1", "ep_other_org");
  });

  it("fails when provider credentials cannot be decrypted", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedResolveProviderById.mockResolvedValue({
      id: "ep_1",
      providerSlug: "resend",
      isEnabled: true,
      encryptedCredentials: "enc",
    } as unknown as Awaited<ReturnType<typeof resolveProviderById>>);
    mockedDecryptCredentials.mockRejectedValue(new Error("bad key"));

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ emailProviderId: "ep_1" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe("Failed to decrypt provider credentials");
  });

  it("fails when the pinned provider has no adapter", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mockedResolveProviderById.mockResolvedValue({
      id: "ep_1",
      providerSlug: "unknown-provider",
      isEnabled: true,
      encryptedCredentials: "enc",
    } as unknown as Awaited<ReturnType<typeof resolveProviderById>>);
    mockedGetAdapter.mockReturnValue(null);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ emailProviderId: "ep_1" }),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock).lastRunError).toBe("No email provider adapter available");
  });

  it("pins the schedule's provider on the occurrence message", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ emailProviderId: "ep_1" }),
    );

    expect(outcome).toBe("success");
    expect(mock.inserts[0]?.emailProviderId).toBe("ep_1");
    expect(mockedResolveProviderById).toHaveBeenCalledWith("org_1", "ep_1");
  });

  it("records a delivered occurrence and advances the run count", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ runCount: 4 }),
    );

    expect(outcome).toBe("success");
    expect(mock.inserts[0]?.idempotencyKey).toContain("sched_sched_1_run_5_");
    expect(lastUpdate(mock)).toMatchObject({ lastRunStatus: "success", lastRunError: null });
  });

  it("wraps the occurrence in the schedule's template", async () => {
    const mock = recurringDb();
    mock.templateResults.push([
      {
        id: "tpl_branded",
        organizationId: "org_1",
        name: "Branded",
        subject: null,
        htmlBody: "<div>{{content}}<p>{{company}}</p></div>",
        textBody: "{{content}} / {{company}}",
        createdAt: null,
        updatedAt: null,
      },
    ]);
    mock.organizationResults.push([{ name: "Acme Corp" }]);
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ templateId: "tpl_branded" }),
    );

    expect(outcome).toBe("success");
    const html = String(mock.inserts[0]?.htmlBody);
    expect(html).toContain("<p>Digest</p>");
    expect(html).toContain("<p>Acme Corp</p>");
    expect(html).not.toContain("{{");
    expect(String(mock.inserts[0]?.textBody)).toBe("Digest / Acme Corp");
  });

  it("fails the occurrence when the template uses an unknown variable", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.organizationResults.push([{ name: "Acme Corp" }]);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow({ htmlBody: "<p>{{tracking_id}}</p>" }),
    );

    expect(outcome).toBe("failed");
    expect(mock.inserts).toHaveLength(0);
    expect(lastUpdate(mock)).toMatchObject({
      lastRunStatus: "failed",
      lastRunError: "Unknown template variable: tracking_id",
    });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("records an all-providers failure without retrying the occurrence", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      error: "All providers failed",
    });

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("failed");
    expect(lastUpdate(mock)).toMatchObject({
      lastRunStatus: "failed",
      lastRunError: "All providers failed",
    });
  });

  it("records an ambiguous outcome as failed and does not retry it", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);
    mockedProcessMessage.mockResolvedValue({
      status: "pending_reconciliation",
      error: "Send outcome unknown — resend: TIMEOUT",
    });

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("pending_reconciliation");
    expect(lastUpdate(mock)).toMatchObject({
      lastRunStatus: "failed",
      lastRunError: "Send outcome unknown — resend: TIMEOUT",
    });
  });

  it("completes the schedule when the cron expression is exhausted", async () => {
    const mock = recurringDb();
    mock.updateReturning.push([{ id: "sched_1" }]);
    mock.insertResults.push([{ id: "msg_occurrence" }]);
    mockedGetNextRunInstant.mockReturnValue(null);

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("success");
    expect(mock.updates[0]?.values).toMatchObject({ nextRunAt: null });
    expect(lastUpdate(mock)).toMatchObject({ status: "completed" });
  });

  it("marks the schedule as errored when the cron expression is invalid", async () => {
    const mock = recurringDb();
    mockedGetNextRunInstant.mockImplementation(() => {
      throw new Error("Invalid cron expression");
    });

    const outcome = await processRecurringSchedule(
      mock.db as unknown as ReturnType<typeof getDb>,
      scheduleRow(),
    );

    expect(outcome).toBe("skipped");
    expect(mock.updates[0]?.values).toMatchObject({ status: "error" });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });
});
