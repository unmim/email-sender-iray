import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

vi.mock("@/lib/services/paddle", () => ({
  applySubscriptionEventInternal: vi.fn(),
  applySubscriptionStatusInternal: vi.fn(),
  findSubscriptionByCustomerIdInternal: vi.fn(),
  findSubscriptionByPaddleIdInternal: vi.fn(),
}));

vi.mock("@/lib/billing/checkout-token", () => ({
  verifyCheckoutToken: vi.fn(),
}));

vi.mock("@/lib/paddle/config", () => ({
  getPlanSlugForPaddlePriceId: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { organizations, plans } from "@/lib/db/schema";
import type { Subscription } from "@/lib/db/schema";
import {
  applySubscriptionEventInternal,
  applySubscriptionStatusInternal,
  findSubscriptionByCustomerIdInternal,
  findSubscriptionByPaddleIdInternal,
} from "@/lib/services/paddle";
import { verifyCheckoutToken } from "@/lib/billing/checkout-token";
import { getPlanSlugForPaddlePriceId } from "@/lib/paddle/config";
import { processPaddleEvent } from "@/lib/paddle/events";
import type { PaddleEvent, PaddleSubscriptionData } from "@/lib/paddle/types";

const mockedGetDb = vi.mocked(getDb);
const mockedFindByPaddleId = vi.mocked(findSubscriptionByPaddleIdInternal);
const mockedFindByCustomerId = vi.mocked(findSubscriptionByCustomerIdInternal);
const mockedApplyEvent = vi.mocked(applySubscriptionEventInternal);
const mockedApplyStatus = vi.mocked(applySubscriptionStatusInternal);
const mockedVerifyToken = vi.mocked(verifyCheckoutToken);
const mockedPriceToPlan = vi.mocked(getPlanSlugForPaddlePriceId);

const SUBSCRIPTION_ROW: Subscription = {
  id: "sub_local_1",
  organizationId: "org_1",
  paddleSubscriptionId: "sub_ps_1",
  paddleCustomerId: "ct_1",
  planId: "plan_pro",
  includedVolume: 250000,
  status: "active",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  paddleEventOccurredAt: null,
  paddleEventEpochMs: null,
  paddleEventId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const OCCURRED_AT = "2026-09-01T12:00:00.000Z";
const OCCURRED_AT_EPOCH_MS = Date.parse(OCCURRED_AT);

function paddleEvent(
  eventType: string,
  data: unknown,
  overrides: { eventId?: string; occurredAt?: string } = {},
): PaddleEvent {
  return {
    event_id: overrides.eventId ?? "evt_001",
    event_type: eventType,
    occurred_at: overrides.occurredAt ?? OCCURRED_AT,
    data: data as Record<string, unknown>,
  };
}

function subscriptionData(overrides: Partial<PaddleSubscriptionData> = {}): PaddleSubscriptionData {
  return {
    id: "sub_ps_1",
    status: "active",
    customer_id: "ct_1",
    ...overrides,
  };
}

function mockDb({
  orgExists,
  planRow = null,
}: {
  orgExists: boolean;
  planRow?: { id: string; includedVolume: number } | null;
}): void {
  const db = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockImplementation((table: unknown) => ({
        where: vi.fn().mockReturnValue({
          limit: vi
            .fn()
            .mockResolvedValue(
              table === organizations
                ? orgExists
                  ? [{ id: "org_1" }]
                  : []
                : planRow
                  ? [planRow]
                  : [],
            ),
        }),
      })),
    }),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
}

function mockServiceDefaults(): void {
  mockedFindByPaddleId.mockResolvedValue(null);
  mockedFindByCustomerId.mockResolvedValue(null);
  mockedApplyEvent.mockResolvedValue({
    subscription: SUBSCRIPTION_ROW,
    applied: true,
    reason: "applied",
  });
  mockedApplyStatus.mockResolvedValue({
    subscription: SUBSCRIPTION_ROW,
    applied: true,
    reason: "applied",
  });
}

describe("processPaddleEvent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    mockDb({ orgExists: false });
    mockServiceDefaults();
    mockedVerifyToken.mockResolvedValue(null);
    mockedPriceToPlan.mockReturnValue(null);
  });

  it("ignores unrelated event types", async () => {
    const result = await processPaddleEvent(paddleEvent("transaction.completed", { id: "tx_1" }));

    expect(result).toEqual({ organizationId: null, action: "ignored" });
    expect(mockedGetDb).not.toHaveBeenCalled();
    expect(mockedApplyEvent).not.toHaveBeenCalled();
  });

  it("skips payment_failed without a subscription id", async () => {
    const result = await processPaddleEvent(
      paddleEvent("transaction.payment_failed", { id: "tx_1" }),
    );

    expect(result).toEqual({
      organizationId: null,
      action: "skipped-no-subscription",
    });
    expect(mockedApplyStatus).not.toHaveBeenCalled();
  });

  it("marks the subscription past_due on payment_failed", async () => {
    const result = await processPaddleEvent(
      paddleEvent("transaction.payment_failed", {
        id: "tx_1",
        subscription_id: "sub_ps_1",
      }),
    );

    expect(mockedApplyStatus).toHaveBeenCalledWith({
      paddleSubscriptionId: "sub_ps_1",
      status: "past_due",
      paddleEventId: "evt_001",
      paddleEventOccurredAt: OCCURRED_AT,
      paddleEventEpochMs: OCCURRED_AT_EPOCH_MS,
    });
    expect(result).toEqual({
      organizationId: "org_1",
      action: "subscription-past_due",
    });
  });

  it("records an out-of-order payment_failed as skipped", async () => {
    mockedApplyStatus.mockResolvedValue({
      subscription: SUBSCRIPTION_ROW,
      applied: false,
      reason: "stale",
    });

    const result = await processPaddleEvent(
      paddleEvent("transaction.payment_failed", {
        id: "tx_1",
        subscription_id: "sub_ps_1",
      }),
    );

    expect(result).toEqual({
      organizationId: "org_1",
      action: "skipped-out-of-order",
    });
  });

  it("records a payment_failed for an unknown subscription as skipped", async () => {
    mockedApplyStatus.mockResolvedValue({
      subscription: null,
      applied: false,
      reason: "missing",
    });

    const result = await processPaddleEvent(
      paddleEvent("transaction.payment_failed", {
        id: "tx_1",
        subscription_id: "sub_missing",
      }),
    );

    expect(result).toEqual({
      organizationId: null,
      action: "skipped-no-subscription",
    });
  });

  it("leaves the state untouched when the timestamp cannot be ordered", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await processPaddleEvent(
      paddleEvent("subscription.activated", subscriptionData(), { occurredAt: "not-a-date" }),
    );

    expect(result.action).toBe("skipped-invalid-occurred-at");
    expect(mockedApplyEvent).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("resolves the organization from a verified checkout token", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({ custom_data: { t: "v1.valid.token" } }),
      ),
    );

    expect(mockedVerifyToken).toHaveBeenCalledWith("v1.valid.token");
    expect(mockedApplyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org_1", planId: "plan_pro" }),
    );
    expect(result.organizationId).toBe("org_1");
  });

  it("passes the ordering watermark to the state change", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });

    await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({ custom_data: { t: "v1.valid.token" } }),
        { eventId: "evt_042", occurredAt: "2026-09-05T08:30:00.123456Z" },
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        paddleEventId: "evt_042",
        paddleEventOccurredAt: "2026-09-05T08:30:00.123456Z",
        paddleEventEpochMs: Date.parse("2026-09-05T08:30:00.123Z"),
      }),
    );
  });

  it("rejects raw custom_data.organizationId without a valid token (spoofing)", async () => {
    mockDb({ orgExists: false });
    mockedVerifyToken.mockResolvedValue(null);

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({
          custom_data: { organizationId: "org_victim", planSlug: "enterprise" },
        }),
      ),
    );

    expect(result).toEqual({
      organizationId: null,
      action: "skipped-no-organization",
    });
    expect(mockedApplyEvent).not.toHaveBeenCalled();
  });

  it("resolves the organization from an existing paddle subscription id", async () => {
    mockDb({ orgExists: false });
    mockedFindByPaddleId.mockResolvedValue({
      ...SUBSCRIPTION_ROW,
      organizationId: "org_paddle",
    });
    mockedApplyStatus.mockResolvedValue({
      subscription: { ...SUBSCRIPTION_ROW, organizationId: "org_paddle" },
      applied: true,
      reason: "applied",
    });

    const result = await processPaddleEvent(
      paddleEvent("subscription.paused", subscriptionData({ status: "paused", custom_data: null })),
    );

    expect(mockedFindByPaddleId).toHaveBeenCalledWith("sub_ps_1");
    expect(mockedApplyStatus).toHaveBeenCalledWith(
      expect.objectContaining({ paddleSubscriptionId: "sub_ps_1", status: "paused" }),
    );
    expect(result).toEqual({
      organizationId: "org_paddle",
      action: "subscription-status-paused",
    });
    expect(mockedApplyEvent).not.toHaveBeenCalled();
  });

  it("resolves the organization from an existing customer id", async () => {
    mockDb({ orgExists: false, planRow: { id: "plan_starter", includedVolume: 50000 } });
    mockedFindByCustomerId.mockResolvedValue({
      ...SUBSCRIPTION_ROW,
      organizationId: "org_customer",
    });
    mockedApplyEvent.mockResolvedValue({
      subscription: { ...SUBSCRIPTION_ROW, organizationId: "org_customer" },
      applied: true,
      reason: "applied",
    });
    mockedPriceToPlan.mockReturnValue("starter");

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({
          items: [{ price: { id: "pri_starter" } }],
          custom_data: null,
        }),
      ),
    );

    expect(mockedFindByCustomerId).toHaveBeenCalledWith("ct_1");
    expect(mockedApplyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org_customer" }),
    );
    expect(result.organizationId).toBe("org_customer");
  });

  it("derives the plan from the paid price id, not from custom_data planSlug", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_starter", includedVolume: 50000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    mockedPriceToPlan.mockReturnValue("starter");

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({
          items: [{ price: { id: "pri_starter" } }],
          custom_data: { t: "v1.valid.token" },
        }),
      ),
    );

    expect(mockedPriceToPlan).toHaveBeenCalledWith("pri_starter");
    expect(mockedApplyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ planId: "plan_starter", includedVolume: 50000 }),
    );
    expect(result.action).toBe("subscription-active");
  });

  it("falls back to the token planSlug when the paid price is not configured", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    mockedPriceToPlan.mockReturnValue(null);

    await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({ custom_data: { t: "v1.valid.token" } }),
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(expect.objectContaining({ planId: "plan_pro" }));
  });

  it("falls back to the existing customer id when the payload omits it", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    mockedFindByPaddleId.mockResolvedValue({
      ...SUBSCRIPTION_ROW,
      paddleCustomerId: "ct_existing",
    });

    await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({
          customer_id: undefined,
          custom_data: { t: "v1.valid.token" },
        }),
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ paddleCustomerId: "ct_existing" }),
    );
  });

  it.each([
    ["trialing", "active"],
    ["past_due", "past_due"],
    ["paused", "paused"],
    ["canceled", "canceled"],
  ])("maps paddle status %s to %s", async (paddleStatus, expected) => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({
          status: paddleStatus,
          custom_data: { t: "v1.valid.token" },
        }),
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(expect.objectContaining({ status: expected }));
    expect(result.action).toBe(`subscription-${expected}`);
  });

  it("keeps the subscription active while a cancel is only scheduled for period end", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({
          status: "active",
          scheduled_change: { action: "cancel", effective_at: "2026-10-01T00:00:00Z" },
          custom_data: { t: "v1.valid.token" },
        }),
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(expect.objectContaining({ status: "active" }));
    expect(result.action).toBe("subscription-active");
  });

  it("withholds the entitlement when Paddle reports an unknown status", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({
          status: "something_new",
          scheduled_change: null,
          custom_data: { t: "v1.valid.token" },
        }),
      ),
    );

    expect(mockedApplyEvent).toHaveBeenCalledWith(expect.objectContaining({ status: "paused" }));
    expect(result.action).toBe("subscription-paused");
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("updates status only when no plan resolves but the subscription exists", async () => {
    mockDb({ orgExists: false });
    mockedFindByPaddleId.mockResolvedValue(SUBSCRIPTION_ROW);

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.resumed",
        subscriptionData({ status: "active", custom_data: null }),
      ),
    );

    expect(mockedApplyStatus).toHaveBeenCalledWith(
      expect.objectContaining({ paddleSubscriptionId: "sub_ps_1", status: "active" }),
    );
    expect(result).toEqual({
      organizationId: "org_1",
      action: "subscription-status-active",
    });
    expect(mockedApplyEvent).not.toHaveBeenCalled();
  });

  it("skips when the organization resolves but no plan or subscription exists", async () => {
    mockDb({ orgExists: true });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    mockedFindByPaddleId.mockResolvedValue(null);

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.activated",
        subscriptionData({ custom_data: { t: "v1.valid.token" } }),
      ),
    );

    expect(result).toEqual({
      organizationId: "org_1",
      action: "skipped-no-plan",
    });
    expect(mockedApplyEvent).not.toHaveBeenCalled();
    expect(mockedApplyStatus).not.toHaveBeenCalled();
  });

  it("records a terminal subscription state as skipped", async () => {
    mockDb({
      orgExists: true,
      planRow: { id: "plan_pro", includedVolume: 250000 },
    });
    mockedVerifyToken.mockResolvedValue({
      organizationId: "org_1",
      planSlug: "pro",
      expiresAt: Date.now() + 1000,
    });
    mockedApplyEvent.mockResolvedValue({
      subscription: { ...SUBSCRIPTION_ROW, status: "canceled" },
      applied: false,
      reason: "terminal",
    });

    const result = await processPaddleEvent(
      paddleEvent(
        "subscription.updated",
        subscriptionData({ status: "active", custom_data: { t: "v1.valid.token" } }),
      ),
    );

    expect(result.action).toBe("skipped-terminal-status");
  });
});
