import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import {
  cancelOneTimeSchedule,
  getOneTimeSchedule,
  listOneTimeSchedules,
} from "@/lib/scheduling/read-one-time-schedules";
import type { EmailMessage } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);

interface SelectChain {
  orderBy: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  offset: ReturnType<typeof vi.fn>;
  then: PromiseLike<unknown>["then"];
}

function scheduleRow(overrides: Partial<EmailMessage> = {}): EmailMessage {
  return {
    id: "msg_schedule_001",
    organizationId: "org_001",
    apiKeyId: "ak_001",
    idempotencyKey: "schedule:v1:invoice-42",
    fromAddress: "sender@example.com",
    replyToAddress: "support@example.com",
    toAddresses: JSON.stringify(["recipient@example.com"]),
    subject: "Scheduled hello",
    htmlBody: "<p>Hello</p>",
    textBody: null,
    tag: "newsletter",
    status: "scheduled",
    scheduledAt: "2026-11-20T12:00:00.000Z",
    scheduleId: null,
    isTest: false,
    emailProviderId: null,
    finalProviderId: null,
    attemptCount: 0,
    totalCostMicros: "0",
    metadata: JSON.stringify({
      __esiray_api_schedule: {
        version: 1,
        fingerprint: "fingerprint",
        idempotencyKey: "invoice-42",
      },
    }),
    createdAt: "2026-11-19T12:00:00.000Z",
    completedAt: null,
    ...overrides,
  };
}

function mockDatabase(
  options: {
    rows?: EmailMessage[];
    updated?: EmailMessage[];
  } = {},
) {
  const rows = options.rows ?? [];
  const selectChain: SelectChain = {
    orderBy: vi.fn(() => selectChain),
    limit: vi.fn(() => selectChain),
    offset: vi.fn(async () => rows),
    then: Promise.resolve(rows).then.bind(Promise.resolve(rows)),
  };
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => selectChain),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => options.updated ?? []),
        })),
      })),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, selectChain };
}

describe("one-time schedule read and cancellation services", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("lists a page of schedules and reports whether more results exist", async () => {
    mockDatabase({ rows: [scheduleRow(), scheduleRow({ id: "msg_schedule_002" })] });

    const result = await listOneTimeSchedules("org_001", { limit: 1, offset: 0 });

    expect(result.schedules).toHaveLength(1);
    expect(result.schedules[0]).toMatchObject({
      id: "msg_schedule_001",
      status: "scheduled",
      to: ["recipient@example.com"],
      reply_to: "support@example.com",
      scheduled_at: "2026-11-20T12:00:00.000Z",
      idempotency_key: "invoice-42",
    });
    expect(result.pagination).toEqual({ limit: 1, offset: 0, count: 1, hasMore: true });
  });

  it("returns a schedule scoped to the authenticated organization", async () => {
    mockDatabase({ rows: [scheduleRow()] });

    const result = await getOneTimeSchedule("org_001", "msg_schedule_001");

    expect(result.id).toBe("msg_schedule_001");
  });

  it("returns 404 when the schedule is not visible in the organization", async () => {
    mockDatabase({ rows: [] });

    await expect(getOneTimeSchedule("org_001", "msg_other")).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("cancels a scheduled email with a conditional state transition", async () => {
    mockDatabase({
      updated: [
        scheduleRow({
          status: "cancelled",
          completedAt: "2026-11-19T13:00:00.000Z",
        }),
      ],
    });

    const result = await cancelOneTimeSchedule("org_001", "msg_schedule_001");

    expect(result.status).toBe("cancelled");
    expect(result.completed_at).toBe("2026-11-19T13:00:00.000Z");
  });

  it("reports a conflict when the engine claimed the schedule while cancelling", async () => {
    mockDatabase({ rows: [scheduleRow({ status: "sending" })], updated: [] });

    await expect(cancelOneTimeSchedule("org_001", "msg_schedule_001")).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
    });
  });

  it("rejects cancellation when the schedule already reached a terminal state", async () => {
    mockDatabase({ rows: [scheduleRow({ status: "delivered" })], updated: [] });

    await expect(cancelOneTimeSchedule("org_001", "msg_schedule_001")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });
  });

  it("rejects cancellation when the schedule was already cancelled", async () => {
    mockDatabase({ rows: [scheduleRow({ status: "cancelled" })], updated: [] });

    await expect(cancelOneTimeSchedule("org_001", "msg_schedule_001")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });
  });

  it("returns 404 when a schedule disappears during cancellation", async () => {
    mockDatabase({ rows: [], updated: [] });

    await expect(cancelOneTimeSchedule("org_001", "msg_schedule_001")).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("reports a concurrent state change when the schedule remains scheduled", async () => {
    mockDatabase({ rows: [scheduleRow({ status: "scheduled" })], updated: [] });

    await expect(cancelOneTimeSchedule("org_001", "msg_schedule_001")).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
    });
  });
});
