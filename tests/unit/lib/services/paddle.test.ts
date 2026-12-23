import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { paddleEvents } from "@/lib/db/schema";
import type { Subscription } from "@/lib/db/schema";
import {
  recordPaddleEventInternal,
  markPaddleEventInternal,
  setPaddleEventOrganization,
  applySubscriptionEventInternal,
  applySubscriptionStatusInternal,
  findSubscriptionByPaddleIdInternal,
  findSubscriptionByCustomerIdInternal,
} from "@/lib/services/paddle";

const mockedGetDb = vi.mocked(getDb);

interface DbMock {
  db: unknown;
  insertValues: ReturnType<typeof vi.fn>;
  updateSet: ReturnType<typeof vi.fn>;
  selectLimit: ReturnType<typeof vi.fn>;
}

function createDbMock({
  insertReturning = [] as Record<string, unknown>[],
  selectRows = [] as Record<string, unknown>[][],
  updateReturningQueue = [] as Record<string, unknown>[][],
} = {}): DbMock {
  let selectCall = 0;
  const updateQueue = [...updateReturningQueue];

  const insertValues = vi.fn(() => ({
    returning: vi.fn().mockResolvedValue(insertReturning),
    onConflictDoNothing: vi.fn(() => ({
      returning: vi.fn().mockResolvedValue(insertReturning),
    })),
  }));

  const makeWhere = () => {
    const promise = Promise.resolve(undefined) as Promise<undefined> & {
      returning: ReturnType<typeof vi.fn>;
    };
    promise.returning = vi
      .fn()
      .mockImplementation(() => Promise.resolve(updateQueue.shift() ?? []));
    return promise;
  };

  const updateSet = vi.fn(() => ({
    where: vi.fn(() => makeWhere()),
  }));

  const selectLimit = vi.fn(() => {
    const rows = selectRows[selectCall] ?? [];
    selectCall += 1;
    return Promise.resolve(rows);
  });

  const db = {
    insert: vi.fn(() => ({ values: insertValues })),
    update: vi.fn(() => ({ set: updateSet })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: selectLimit })),
      })),
    })),
  };

  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, insertValues, updateSet, selectLimit };
}

const EVENT_ROW = {
  id: "pe_row_1",
  paddleEventId: "evt_001",
  eventType: "subscription.activated",
  organizationId: null,
  occurredAt: "2026-09-01T12:00:00.000Z",
  rawPayload: "{}",
  status: "received",
  action: null,
  processingError: null,
  receivedAt: "2026-09-01T12:00:01.000Z",
  processedAt: null,
};

const SUBSCRIPTION_ROW: Subscription = {
  id: "sub_local_1",
  organizationId: "org_1",
  paddleSubscriptionId: "sub_ps_1",
  paddleCustomerId: "ct_1",
  planId: "plan_starter",
  includedVolume: 50000,
  status: "active",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  paddleEventOccurredAt: null,
  paddleEventEpochMs: null,
  paddleEventId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const INPUT = {
  paddleEventId: "evt_001",
  eventType: "subscription.activated",
  occurredAt: "2026-09-01T12:00:00.000Z",
  rawPayload: '{"event_id":"evt_001"}',
};

const EVENT_INPUT = {
  organizationId: "org_1",
  paddleSubscriptionId: "sub_ps_1",
  paddleCustomerId: "ct_1",
  planId: "plan_starter",
  includedVolume: 50000,
  status: "active" as const,
  currentPeriodStart: "2026-09-01T00:00:00.000Z",
  currentPeriodEnd: "2026-10-01T00:00:00.000Z",
  paddleEventId: "evt_002",
  paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
  paddleEventEpochMs: Date.parse("2026-09-02T12:00:00.000Z"),
};

const EPOCH_2026_09_02 = Date.parse("2026-09-02T12:00:00.000Z");
const EPOCH_2026_09_01 = Date.parse("2026-09-01T12:00:00.000Z");

describe("recordPaddleEventInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns a fresh event when the insert succeeds", async () => {
    const { insertValues, selectLimit } = createDbMock({
      insertReturning: [EVENT_ROW],
    });

    const result = await recordPaddleEventInternal(INPUT);

    expect(result).toEqual({ event: EVENT_ROW, duplicate: false });
    expect(insertValues).toHaveBeenCalledWith({
      paddleEventId: "evt_001",
      eventType: "subscription.activated",
      occurredAt: "2026-09-01T12:00:00.000Z",
      rawPayload: '{"event_id":"evt_001"}',
      status: "received",
    });
    expect(selectLimit).not.toHaveBeenCalled();
  });

  it("uses onConflictDoNothing with the paddleEventId target", async () => {
    const { insertValues } = createDbMock({ insertReturning: [EVENT_ROW] });

    await recordPaddleEventInternal(INPUT);

    const chain = insertValues.mock.results[0]?.value as {
      onConflictDoNothing: ReturnType<typeof vi.fn>;
    };
    expect(chain.onConflictDoNothing).toHaveBeenCalledWith({
      target: paddleEvents.paddleEventId,
    });
  });

  it("returns the existing row as a duplicate when the insert conflicts", async () => {
    createDbMock({
      insertReturning: [],
      selectRows: [[EVENT_ROW]],
    });

    const result = await recordPaddleEventInternal(INPUT);

    expect(result).toEqual({ event: EVENT_ROW, duplicate: true });
  });

  it("throws when a conflicting insert yields no row to fall back on", async () => {
    createDbMock({ insertReturning: [], selectRows: [[]] });

    await expect(recordPaddleEventInternal(INPUT)).rejects.toThrow(
      "Failed to record Paddle event evt_001",
    );
  });
});

describe("markPaddleEventInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("stamps processedAt and clears the error when marking processed", async () => {
    const { updateSet } = createDbMock();

    await markPaddleEventInternal("pe_row_1", { status: "processed" });

    expect(updateSet).toHaveBeenCalledWith({
      status: "processed",
      action: null,
      processingError: null,
      processedAt: expect.any(String),
    });
  });

  it("records the action of the processed event", async () => {
    const { updateSet } = createDbMock();

    await markPaddleEventInternal("pe_row_1", {
      status: "processed",
      action: "skipped-out-of-order",
    });

    expect(updateSet).toHaveBeenCalledWith({
      status: "processed",
      action: "skipped-out-of-order",
      processingError: null,
      processedAt: expect.any(String),
    });
  });

  it("stores the processing error when marking failed", async () => {
    const { updateSet } = createDbMock();

    await markPaddleEventInternal("pe_row_1", {
      status: "failed",
      processingError: "boom",
    });

    expect(updateSet).toHaveBeenCalledWith({
      status: "failed",
      action: null,
      processingError: "boom",
      processedAt: null,
    });
  });

  it("records a null error when failing without details", async () => {
    const { updateSet } = createDbMock();

    await markPaddleEventInternal("pe_row_1", { status: "failed" });

    expect(updateSet).toHaveBeenCalledWith({
      status: "failed",
      action: null,
      processingError: null,
      processedAt: null,
    });
  });
});

describe("setPaddleEventOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("writes the organization id onto the event row", async () => {
    const { updateSet } = createDbMock();

    await setPaddleEventOrganization("pe_row_1", "org_9");

    expect(updateSet).toHaveBeenCalledWith({ organizationId: "org_9" });
  });
});

describe("applySubscriptionEventInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("inserts the subscription when the organization has none", async () => {
    const inserted = { ...SUBSCRIPTION_ROW, id: "sub_new" };
    const { insertValues } = createDbMock({
      selectRows: [[], []],
      insertReturning: [inserted],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result).toEqual({ subscription: inserted, applied: true, reason: "applied" });
    expect(insertValues).toHaveBeenCalledWith({
      organizationId: "org_1",
      paddleSubscriptionId: "sub_ps_1",
      paddleCustomerId: "ct_1",
      planId: "plan_starter",
      includedVolume: 50000,
      status: "active",
      currentPeriodStart: "2026-09-01T00:00:00.000Z",
      currentPeriodEnd: "2026-10-01T00:00:00.000Z",
      updatedAt: expect.any(String),
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_02,
    });
  });

  it("updates the existing row and stores the ordering watermark", async () => {
    const updated = {
      ...SUBSCRIPTION_ROW,
      status: "paused" as const,
      paddleEventId: "evt_002",
      paddleEventEpochMs: EPOCH_2026_09_02,
    };
    const { insertValues, updateSet } = createDbMock({
      selectRows: [[SUBSCRIPTION_ROW]],
      updateReturningQueue: [[updated]],
    });

    const result = await applySubscriptionEventInternal({
      ...EVENT_INPUT,
      status: "paused",
    });

    expect(result.applied).toBe(true);
    expect(insertValues).not.toHaveBeenCalled();
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "paused",
        paddleEventId: "evt_002",
        paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
        paddleEventEpochMs: EPOCH_2026_09_02,
      }),
    );
  });

  it("skips an event that happened before the stored watermark", async () => {
    const { insertValues, updateSet } = createDbMock({
      selectRows: [
        [
          {
            ...SUBSCRIPTION_ROW,
            paddleEventId: "evt_003",
            paddleEventEpochMs: EPOCH_2026_09_02,
          },
        ],
      ],
    });

    const result = await applySubscriptionEventInternal({
      ...EVENT_INPUT,
      paddleEventId: "evt_002",
      paddleEventEpochMs: EPOCH_2026_09_01,
    });

    expect(result).toEqual({
      subscription: expect.objectContaining({ id: "sub_local_1" }),
      applied: false,
      reason: "stale",
    });
    expect(updateSet).not.toHaveBeenCalled();
    expect(insertValues).not.toHaveBeenCalled();
  });

  it("skips the repeated delivery of the event that is already applied", async () => {
    const { updateSet } = createDbMock({
      selectRows: [
        [
          {
            ...SUBSCRIPTION_ROW,
            paddleEventId: "evt_002",
            paddleEventEpochMs: EPOCH_2026_09_02,
          },
        ],
      ],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("stale");
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("breaks a timestamp tie with the event id", async () => {
    const updated = {
      ...SUBSCRIPTION_ROW,
      paddleEventId: "evt_002",
      paddleEventEpochMs: EPOCH_2026_09_02,
    };
    const { updateSet } = createDbMock({
      selectRows: [
        [
          {
            ...SUBSCRIPTION_ROW,
            paddleEventId: "evt_001",
            paddleEventEpochMs: EPOCH_2026_09_02,
          },
        ],
      ],
      updateReturningQueue: [[updated]],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result.applied).toBe(true);
    expect(updateSet).toHaveBeenCalled();
  });

  it("does not revive a canceled subscription", async () => {
    const { updateSet } = createDbMock({
      selectRows: [
        [
          {
            ...SUBSCRIPTION_ROW,
            status: "canceled" as const,
            paddleEventId: "evt_001",
            paddleEventEpochMs: EPOCH_2026_09_01,
          },
        ],
      ],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result).toEqual({
      subscription: expect.objectContaining({ status: "canceled" }),
      applied: false,
      reason: "terminal",
    });
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("reports a lost race when the conditional update matches nothing", async () => {
    const { updateSet } = createDbMock({
      selectRows: [[SUBSCRIPTION_ROW]],
      updateReturningQueue: [[]],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("stale");
    expect(updateSet).toHaveBeenCalled();
  });

  it("applies to the row of the organization when the paddle id differs", async () => {
    const updated = { ...SUBSCRIPTION_ROW, paddleSubscriptionId: "sub_ps_2" };
    const { insertValues, updateSet } = createDbMock({
      selectRows: [[SUBSCRIPTION_ROW]],
      updateReturningQueue: [[updated]],
    });

    const result = await applySubscriptionEventInternal({
      ...EVENT_INPUT,
      paddleSubscriptionId: "sub_ps_2",
    });

    expect(result.applied).toBe(true);
    expect(insertValues).not.toHaveBeenCalled();
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ paddleSubscriptionId: "sub_ps_2" }),
    );
  });

  it("re-reads the row when a concurrent insert won the race", async () => {
    const updated = { ...SUBSCRIPTION_ROW, id: "sub_raced" };
    const { updateSet } = createDbMock({
      selectRows: [[], [], [{ ...SUBSCRIPTION_ROW, id: "sub_raced" }]],
      insertReturning: [],
      updateReturningQueue: [[updated]],
    });

    const result = await applySubscriptionEventInternal(EVENT_INPUT);

    expect(result.applied).toBe(true);
    expect(updateSet).toHaveBeenCalled();
  });
});

describe("applySubscriptionStatusInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("updates the status and stores the ordering watermark", async () => {
    const updated = {
      ...SUBSCRIPTION_ROW,
      status: "past_due" as const,
      paddleEventId: "evt_002",
      paddleEventEpochMs: EPOCH_2026_09_02,
    };
    const { updateSet } = createDbMock({
      selectRows: [[SUBSCRIPTION_ROW]],
      updateReturningQueue: [[updated]],
    });

    const result = await applySubscriptionStatusInternal({
      paddleSubscriptionId: "sub_ps_1",
      status: "past_due",
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_02,
    });

    expect(result.applied).toBe(true);
    expect(updateSet).toHaveBeenCalledWith({
      status: "past_due",
      updatedAt: expect.any(String),
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_02,
    });
  });

  it("skips an event that happened before the stored watermark", async () => {
    const { updateSet } = createDbMock({
      selectRows: [
        [
          {
            ...SUBSCRIPTION_ROW,
            paddleEventId: "evt_003",
            paddleEventEpochMs: EPOCH_2026_09_02,
          },
        ],
      ],
    });

    const result = await applySubscriptionStatusInternal({
      paddleSubscriptionId: "sub_ps_1",
      status: "past_due",
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-01T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_01,
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("stale");
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("does not revive a canceled subscription", async () => {
    const { updateSet } = createDbMock({
      selectRows: [[{ ...SUBSCRIPTION_ROW, status: "canceled" as const }]],
    });

    const result = await applySubscriptionStatusInternal({
      paddleSubscriptionId: "sub_ps_1",
      status: "past_due",
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_02,
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("terminal");
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("reports a missing subscription", async () => {
    createDbMock({ selectRows: [[]] });

    const result = await applySubscriptionStatusInternal({
      paddleSubscriptionId: "sub_missing",
      status: "past_due",
      paddleEventId: "evt_002",
      paddleEventOccurredAt: "2026-09-02T12:00:00.000Z",
      paddleEventEpochMs: EPOCH_2026_09_02,
    });

    expect(result).toEqual({ subscription: null, applied: false, reason: "missing" });
  });
});

describe("findSubscriptionByPaddleIdInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the matching row", async () => {
    createDbMock({ selectRows: [[SUBSCRIPTION_ROW]] });

    const result = await findSubscriptionByPaddleIdInternal("sub_ps_1");

    expect(result).toEqual(SUBSCRIPTION_ROW);
  });

  it("returns null when there is no match", async () => {
    createDbMock({ selectRows: [[]] });

    const result = await findSubscriptionByPaddleIdInternal("sub_missing");

    expect(result).toBeNull();
  });
});

describe("findSubscriptionByCustomerIdInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the matching row", async () => {
    createDbMock({ selectRows: [[SUBSCRIPTION_ROW]] });

    const result = await findSubscriptionByCustomerIdInternal("ct_1");

    expect(result).toEqual(SUBSCRIPTION_ROW);
  });

  it("returns null when there is no match", async () => {
    createDbMock({ selectRows: [[]] });

    const result = await findSubscriptionByCustomerIdInternal("ct_missing");

    expect(result).toBeNull();
  });
});
