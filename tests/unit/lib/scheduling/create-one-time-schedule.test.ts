import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  assertScheduledEmailCap: vi.fn(),
  assertScheduleHorizon: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { assertScheduleHorizon, assertScheduledEmailCap } from "@/lib/plan-limits";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { ConflictError, PlanLimitError } from "@/domain/errors";
import type { EmailMessage } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);
const mockedAssertCap = vi.mocked(assertScheduledEmailCap);
const mockedAssertHorizon = vi.mocked(assertScheduleHorizon);

interface DatabaseMock {
  selects: unknown[][];
  inserts: Record<string, unknown>[];
  db: unknown;
}

function scheduleRow(overrides: Partial<EmailMessage> = {}): EmailMessage {
  return {
    id: "msg_schedule_001",
    organizationId: "org_001",
    apiKeyId: "ak_001",
    idempotencyKey: null,
    fromAddress: "sender@example.com",
    replyToAddress: null,
    toAddresses: JSON.stringify(["recipient@example.com"]),
    subject: "Scheduled hello",
    htmlBody: "<p>Hello</p>",
    textBody: null,
    tag: null,
    status: "scheduled",
    scheduledAt: "2026-11-20T12:00:00.000Z",
    scheduleId: null,
    isTest: false,
    emailProviderId: null,
    finalProviderId: null,
    attemptCount: 0,
    totalCostMicros: "0",
    metadata: "{}",
    createdAt: "2026-11-19T12:00:00.000Z",
    completedAt: null,
    ...overrides,
  };
}

function mockDatabase(selects: unknown[][] = [], insertError?: Error): DatabaseMock {
  const queue = [...selects];
  const inserts: Record<string, unknown>[] = [];
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => queue.shift() ?? []),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: Record<string, unknown>) => {
        inserts.push(values);
        if (insertError) throw insertError;
        return {
          returning: vi.fn(async () => [scheduleRow(values as Partial<EmailMessage>)]),
        };
      }),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { selects: queue, inserts, db };
}

const BASE_INPUT = {
  organizationId: "org_001",
  apiKeyId: "ak_001",
  fromAddress: "sender@example.com",
  toAddresses: ["recipient@example.com"],
  subject: "Scheduled hello",
  htmlBody: "<p>Hello</p>",
  scheduledAt: "2026-11-20T12:00:00.000Z",
};

describe("createOneTimeSchedule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedAssertCap.mockResolvedValue(undefined);
    mockedAssertHorizon.mockResolvedValue(undefined);
    mockDatabase();
  });

  it("creates a scheduled message through the shared persistence path", async () => {
    const database = mockDatabase();

    const result = await createOneTimeSchedule(BASE_INPUT);

    expect(result.retry).toBe(false);
    expect(result.message.status).toBe("scheduled");
    expect(database.inserts[0]).toMatchObject({
      organizationId: "org_001",
      apiKeyId: "ak_001",
      fromAddress: "sender@example.com",
      toAddresses: JSON.stringify(["recipient@example.com"]),
      subject: "Scheduled hello",
      status: "scheduled",
      scheduledAt: "2026-11-20T12:00:00.000Z",
    });
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001", expect.anything());
    expect(mockedAssertHorizon).toHaveBeenCalledWith(
      "org_001",
      "2026-11-20T12:00:00.000Z",
      expect.anything(),
    );
  });

  it("canonicalizes an explicit offset to UTC", async () => {
    const database = mockDatabase();

    await createOneTimeSchedule({ ...BASE_INPUT, scheduledAt: "2026-11-20T14:00:00+02:00" });

    expect(database.inserts[0]?.scheduledAt).toBe("2026-11-20T12:00:00.000Z");
  });

  it("replays the same idempotent schedule without inserting another row", async () => {
    const database = mockDatabase();
    const first = await createOneTimeSchedule({
      ...BASE_INPUT,
      idempotencyKey: "invoice-42",
    });
    const existing = scheduleRow({
      ...first.message,
      idempotencyKey: "schedule:v1:invoice-42",
    });
    mockDatabase([[existing]]);

    const replay = await createOneTimeSchedule({
      ...BASE_INPUT,
      idempotencyKey: "invoice-42",
    });

    expect(replay.retry).toBe(true);
    expect(replay.message.id).toBe(first.message.id);
    expect(database.inserts).toHaveLength(1);
  });

  it("rejects reuse of an idempotency key with a different payload", async () => {
    const database = mockDatabase();
    const first = await createOneTimeSchedule({
      ...BASE_INPUT,
      idempotencyKey: "invoice-42",
    });
    const existing = scheduleRow({
      ...first.message,
      idempotencyKey: "schedule:v1:invoice-42",
    });
    mockDatabase([[existing]]);

    await expect(
      createOneTimeSchedule({
        ...BASE_INPUT,
        idempotencyKey: "invoice-42",
        subject: "Different subject",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(database.inserts).toHaveLength(1);
  });

  it("replays the stored schedule when the insert loses an idempotency race", async () => {
    const first = await createOneTimeSchedule({ ...BASE_INPUT, idempotencyKey: "invoice-42" });
    const existing = scheduleRow({
      ...first.message,
      idempotencyKey: "schedule:v1:invoice-42",
    });
    mockDatabase(
      [[], [existing]],
      new Error("UNIQUE constraint failed: email_messages.idempotency_key"),
    );

    const replay = await createOneTimeSchedule({ ...BASE_INPUT, idempotencyKey: "invoice-42" });

    expect(replay.retry).toBe(true);
    expect(replay.message.id).toBe(first.message.id);
  });

  it("rethrows a non-constraint insert failure instead of reporting a retry", async () => {
    mockDatabase([], new Error("D1_ERROR: FOREIGN KEY constraint failed"));

    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, idempotencyKey: "invoice-42" }),
    ).rejects.toThrow("FOREIGN KEY constraint failed");
  });

  it("rejects a provider outside the organization", async () => {
    const database = mockDatabase([[]]);

    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, emailProviderId: "ep_other" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
    expect(database.inserts).toHaveLength(0);
  });

  it("rejects a disabled provider", async () => {
    const database = mockDatabase([[{ id: "ep_001", isEnabled: false }]]);

    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
    expect(database.inserts).toHaveLength(0);
  });

  it("enforces the pending-schedule cap before insertion", async () => {
    const database = mockDatabase();
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 10 pending scheduled emails.",
        "maxPendingScheduledEmails",
      ),
    );

    await expect(createOneTimeSchedule(BASE_INPUT)).rejects.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      statusCode: 402,
    });
    expect(database.inserts).toHaveLength(0);
  });

  it("enforces the scheduling horizon before insertion", async () => {
    const database = mockDatabase();
    mockedAssertHorizon.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows scheduling up to 14 days in advance.",
        "maxScheduleHorizonDays",
      ),
    );

    await expect(createOneTimeSchedule(BASE_INPUT)).rejects.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      statusCode: 402,
    });
    expect(database.inserts).toHaveLength(0);
  });

  it("rejects invalid recipients, bodies, and timestamps", async () => {
    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, toAddresses: ["not-an-email"] }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, htmlBody: undefined, textBody: undefined }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      createOneTimeSchedule({ ...BASE_INPUT, scheduledAt: "2026-11-20T12:00:00" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
