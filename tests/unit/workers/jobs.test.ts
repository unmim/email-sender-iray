import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/webhooks/queue-consumer", () => ({
  DiscardMessageError: class DiscardMessageError extends Error {},
  RetryDeliveryLater: class RetryDeliveryLater extends Error {
    delaySeconds: number;
    constructor(message: string, delaySeconds: number) {
      super(message);
      this.delaySeconds = delaySeconds;
    }
  },
  handleFanoutMessage: vi.fn(),
  handleDeliveryMessage: vi.fn(),
}));

vi.mock("@/lib/billing/retention-purge", () => ({
  purgeExpiredMessages: vi.fn(),
}));

vi.mock("@/lib/reconciliation/resolve", () => ({
  reconcilePendingMessages: vi.fn(),
}));

vi.mock("@/lib/reconciliation/sweep", () => ({
  sweepStaleMessages: vi.fn(),
}));

vi.mock("@/lib/scheduled-messages", () => ({
  processScheduledMessages: vi.fn(),
}));

vi.mock("@/lib/db/d1-client", () => ({
  createD1Db: vi.fn(() => ({ tag: "mock-db" })),
}));

vi.mock("@/lib/encryption", () => ({
  initEncryption: vi.fn(),
}));

import { createD1Db } from "@/lib/db/d1-client";
import { initEncryption } from "@/lib/encryption";
import { purgeExpiredMessages } from "@/lib/billing/retention-purge";
import { reconcilePendingMessages } from "@/lib/reconciliation/resolve";
import { sweepStaleMessages } from "@/lib/reconciliation/sweep";
import { processScheduledMessages } from "@/lib/scheduled-messages";
import {
  DiscardMessageError,
  RetryDeliveryLater,
  handleDeliveryMessage,
  handleFanoutMessage,
} from "@/lib/webhooks/queue-consumer";
import jobsWorker, {
  handleQueue,
  handleScheduled,
  type JobsEnv,
  type JobsQueueBatch,
} from "../../../workers/jobs";

const mockedFanout = vi.mocked(handleFanoutMessage);
const mockedDeliver = vi.mocked(handleDeliveryMessage);
const mockedPurge = vi.mocked(purgeExpiredMessages);
const mockedReconcile = vi.mocked(reconcilePendingMessages);
const mockedSweep = vi.mocked(sweepStaleMessages);
const mockedScheduled = vi.mocked(processScheduledMessages);
const mockedCreateDb = vi.mocked(createD1Db);
const mockedInitEncryption = vi.mocked(initEncryption);

const ENV = {
  DB: {},
  WEBHOOK_DELIVERY: { send: vi.fn() },
  MASTER_ENCRYPTION_KEY: "test-key",
} as unknown as JobsEnv;

function message(overrides: Record<string, unknown> = {}) {
  return {
    body: { payload: { id: "evt_1" } },
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  };
}

function batch(queue: string, messages: ReturnType<typeof message>[]) {
  return { queue, messages } as unknown as JobsQueueBatch;
}

describe("handleQueue", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("routes fan-out queue batches and acknowledges each message", async () => {
    mockedFanout.mockResolvedValue(2);
    const first = message();
    const second = message();

    await handleQueue(batch("esiray-webhook-events", [first, second]), ENV);

    expect(mockedInitEncryption).toHaveBeenCalledWith(ENV);
    expect(mockedCreateDb).toHaveBeenCalledWith(ENV.DB);
    expect(mockedFanout).toHaveBeenCalledTimes(2);
    expect(mockedFanout).toHaveBeenCalledWith({ tag: "mock-db" }, ENV.WEBHOOK_DELIVERY, first.body);
    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(second.ack).toHaveBeenCalledTimes(1);
    expect(mockedDeliver).not.toHaveBeenCalled();
  });

  it("acknowledges discarded fan-out messages without retrying", async () => {
    mockedFanout.mockRejectedValue(new DiscardMessageError("bad body"));
    const first = message();

    await handleQueue(batch("esiray-webhook-events-staging", [first]), ENV);

    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(first.retry).not.toHaveBeenCalled();
  });

  it("retries the batch message when fan-out fails unexpectedly", async () => {
    mockedFanout.mockRejectedValue(new Error("db down"));
    const first = message();

    await handleQueue(batch("esiray-webhook-events", [first]), ENV);

    expect(first.retry).toHaveBeenCalledWith();
    expect(first.ack).not.toHaveBeenCalled();
  });

  it("routes delivery queue batches with the attempt count", async () => {
    mockedDeliver.mockResolvedValue("delivered");
    const first = message({ attempts: 3 });

    await handleQueue(batch("esiray-webhook-delivery", [first]), ENV);

    expect(mockedDeliver).toHaveBeenCalledWith({ tag: "mock-db" }, first.body, 3);
    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(first.retry).not.toHaveBeenCalled();
  });

  it("retries with the requested delay when delivery is deferred", async () => {
    mockedDeliver.mockRejectedValue(new RetryDeliveryLater("busy", 120));
    const first = message({ attempts: 2 });

    await handleQueue(batch("esiray-webhook-delivery", [first]), ENV);

    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 120 });
    expect(first.ack).not.toHaveBeenCalled();
  });

  it("acknowledges discarded delivery messages without retrying", async () => {
    mockedDeliver.mockRejectedValue(new DiscardMessageError("bad body"));
    const first = message();

    await handleQueue(batch("esiray-webhook-delivery", [first]), ENV);

    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(first.retry).not.toHaveBeenCalled();
  });

  it("retries delivery messages on unexpected failures", async () => {
    mockedDeliver.mockRejectedValue(new Error("db down"));
    const first = message();

    await handleQueue(batch("esiray-webhook-delivery", [first]), ENV);

    expect(first.retry).toHaveBeenCalledWith();
    expect(first.ack).not.toHaveBeenCalled();
  });

  it("acknowledges messages from unknown queues", async () => {
    const first = message();

    await handleQueue(batch("esiray-something-else", [first]), ENV);

    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(mockedFanout).not.toHaveBeenCalled();
    expect(mockedDeliver).not.toHaveBeenCalled();
  });
});

describe("handleScheduled", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("runs the retention purge on the monthly cron", async () => {
    mockedPurge.mockResolvedValue({
      orgsExamined: 1,
      messagesDeleted: 2,
      deliveriesDeleted: 1,
      rateLimitWindowsDeleted: 0,
    });

    const result = await handleScheduled("0 3 1 * *", ENV);

    expect(mockedInitEncryption).toHaveBeenCalledWith(ENV);
    expect(mockedPurge).toHaveBeenCalledWith({ tag: "mock-db" });
    expect(result).toBe("purged:2,purged_deliveries:1");
  });

  it("runs the scheduled-message processor on the minute cron and reports every outcome counter", async () => {
    mockedScheduled.mockResolvedValue({
      processed: 2,
      failed: 1,
      pendingReconciliation: 1,
      recurringProcessed: 3,
      recurringFailed: 0,
      recurringPendingReconciliation: 1,
      aiPendingApproval: 2,
    });

    const result = await handleScheduled("* * * * *", ENV);

    expect(mockedInitEncryption).toHaveBeenCalledWith(ENV);
    expect(mockedScheduled).toHaveBeenCalledTimes(1);
    expect(result).toBe(
      [
        "scheduled_processed:2",
        "scheduled_failed:1",
        "scheduled_pending_reconciliation:1",
        "recurring_processed:3",
        "recurring_failed:0",
        "recurring_pending_reconciliation:1",
        "ai_pending_approval:2",
      ].join(","),
    );
  });

  it("runs the nightly stale sweep and reconciliation on the daily cron", async () => {
    mockedSweep.mockResolvedValue({
      stalePendingReconciliation: [{ id: "msg_a", organizationId: "org_1", ageMs: 1 }],
      stuckSending: [],
    });
    mockedReconcile.mockResolvedValue({
      examined: 2,
      reissued: 1,
      probeResolved: 1,
      probeAwaitingResolution: 0,
      reissueFailed: 0,
      leftForOperator: 0,
      errored: 0,
    });

    const result = await handleScheduled("30 4 * * *", ENV);

    expect(mockedInitEncryption).toHaveBeenCalledWith(ENV);
    expect(mockedSweep).toHaveBeenCalledWith({ tag: "mock-db" });
    expect(mockedReconcile).toHaveBeenCalledWith({ tag: "mock-db" });
    expect(result).toBe(
      [
        "stale_pending_reconciliation:1",
        "stuck_sending:0",
        "reconciliation_examined:2",
        "reissued:1",
        "probe_resolved:1",
        "probe_awaiting:0",
        "reissue_failed:0",
        "left_for_operator:0",
        "errored:0",
      ].join(","),
    );
  });

  it("skips schedules that do not match the monthly cron", async () => {
    const result = await handleScheduled("*/15 * * * *", ENV);

    expect(result).toBe("skipped");
    expect(mockedPurge).not.toHaveBeenCalled();
    expect(mockedSweep).not.toHaveBeenCalled();
    expect(mockedReconcile).not.toHaveBeenCalled();
  });
});

describe("jobsWorker.scheduled", () => {
  const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  beforeEach(() => {
    vi.resetAllMocks();
    consoleLog.mockClear();
    consoleError.mockClear();
  });

  it("logs the run summary on success", async () => {
    mockedReconcile.mockResolvedValue({
      examined: 0,
      reissued: 0,
      probeResolved: 0,
      probeAwaitingResolution: 0,
      reissueFailed: 0,
      leftForOperator: 0,
      errored: 0,
    });
    mockedSweep.mockResolvedValue({ stalePendingReconciliation: [], stuckSending: [] });

    await jobsWorker.scheduled({ cron: "30 4 * * *" }, ENV);

    const logCall = consoleLog.mock.calls[0];
    expect(logCall).toHaveLength(1);
    expect(JSON.parse(String(logCall?.[0]))).toMatchObject({
      level: "info",
      event: "jobs.scheduled_completed",
      cron: "30 4 * * *",
      summary:
        "stale_pending_reconciliation:0,stuck_sending:0,reconciliation_examined:0,reissued:0,probe_resolved:0,probe_awaiting:0,reissue_failed:0,left_for_operator:0,errored:0",
    });
  });

  it("logs and re-throws failures so the cron run is retried and visible", async () => {
    mockedPurge.mockRejectedValue(new Error("db down"));

    await expect(jobsWorker.scheduled({ cron: "0 3 1 * *" }, ENV)).rejects.toThrow("db down");

    const errorCall = consoleError.mock.calls[0];
    expect(errorCall).toHaveLength(1);
    expect(JSON.parse(String(errorCall?.[0]))).toMatchObject({
      level: "error",
      event: "jobs.scheduled_failed",
      cron: "0 3 1 * *",
      error: { name: "Error", message: "db down" },
    });
  });
});
