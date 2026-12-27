import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/billing/checkout-token", () => ({
  signCheckoutToken: vi.fn(),
}));
vi.mock("@/lib/paddle/client", () => ({
  createCheckoutTransaction: vi.fn(),
  updatePaddleSubscriptionPrice: vi.fn(),
  cancelPaddleSubscription: vi.fn(),
}));
vi.mock("@/lib/paddle/config", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    getPaddlePriceIdForPlanSlug: vi.fn(),
  };
});

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { signCheckoutToken } from "@/lib/billing/checkout-token";
import {
  createCheckoutTransaction,
  updatePaddleSubscriptionPrice,
  cancelPaddleSubscription,
} from "@/lib/paddle/client";
import { getPaddlePriceIdForPlanSlug } from "@/lib/paddle/config";
import { startCheckout, cancelSubscriptionAtPeriodEnd } from "@/actions/billing/checkout";
import { plans } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedSignToken = vi.mocked(signCheckoutToken);
const mockedCreateCheckout = vi.mocked(createCheckoutTransaction);
const mockedUpdatePrice = vi.mocked(updatePaddleSubscriptionPrice);
const mockedCancel = vi.mocked(cancelPaddleSubscription);
const mockedGetPriceId = vi.mocked(getPaddlePriceIdForPlanSlug);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role,
    user: { id: "user_1", email: "admin@test.com", name: "Admin", role: "user" },
  } as unknown as Membership;
}

interface DbMockConfig {
  planRows: Record<string, unknown>[];
  subscriptionRows: Record<string, unknown>[];
}

function installDb({ planRows, subscriptionRows }: DbMockConfig): void {
  const db = {
    select: vi.fn().mockImplementation(() => ({
      from: vi.fn().mockImplementation((table: unknown) => ({
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue(table === plans ? planRows : subscriptionRows),
      })),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
}

const PLAN_ROW = { id: "plan_pro", includedVolume: 250000 };
const ACTIVE_SUB_ROW = {
  id: "sub_local_1",
  paddleSubscriptionId: "sub_ps_1",
  status: "active",
  planId: "plan_starter",
};

describe("startCheckout", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedGetPriceId.mockReturnValue("pri_pro");
    mockedSignToken.mockResolvedValue("v1.token.hmac");
    mockedCreateCheckout.mockResolvedValue({
      id: "txn_001",
      status: "draft",
      checkout: { url: "https://pay.paddle.com/txn_001" },
    });
    mockedUpdatePrice.mockResolvedValue({ id: "sub_ps_1", status: "active" });
  });

  it("creates a Paddle checkout with a signed org-binding token when no subscription exists", async () => {
    installDb({ planRows: [PLAN_ROW], subscriptionRows: [] });

    const result = await startCheckout({
      organizationId: "org_001",
      planSlug: "pro",
    });

    expect(mockedSignToken).toHaveBeenCalledWith({
      organizationId: "org_001",
      planSlug: "pro",
    });
    expect(mockedCreateCheckout).toHaveBeenCalledWith({
      priceId: "pri_pro",
      customData: { t: "v1.token.hmac" },
    });
    expect(result).toEqual({
      mode: "checkout",
      checkoutUrl: "https://pay.paddle.com/txn_001",
      transactionId: "txn_001",
    });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "billing.checkout_started",
        organizationId: "org_001",
      }),
    );
    expect(mockedUpdatePrice).not.toHaveBeenCalled();
  });

  it("switches the plan via a Paddle subscription update when an active subscription exists", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [{ ...ACTIVE_SUB_ROW, planId: "plan_starter" }],
    });

    const result = await startCheckout({
      organizationId: "org_001",
      planSlug: "pro",
    });

    expect(mockedUpdatePrice).toHaveBeenCalledWith({
      subscriptionId: "sub_ps_1",
      priceId: "pri_pro",
    });
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
    expect(result).toEqual({ mode: "plan_changed", planSlug: "pro" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "billing.plan_change_requested" }),
    );
  });

  it("starts a fresh checkout for a canceled subscription instead of a plan change", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [{ ...ACTIVE_SUB_ROW, status: "canceled" }],
    });

    const result = await startCheckout({
      organizationId: "org_001",
      planSlug: "pro",
    });

    expect(mockedUpdatePrice).not.toHaveBeenCalled();
    expect(result).toMatchObject({ mode: "checkout" });
  });

  it("returns 409 when already subscribed to the requested plan", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [{ ...ACTIVE_SUB_ROW, planId: "plan_pro" }],
    });

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
    expect(mockedUpdatePrice).not.toHaveBeenCalled();
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("rejects non-self-serve plans with 400", async () => {
    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "free" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns 400 when the plan has no configured Paddle price id", async () => {
    mockedGetPriceId.mockReturnValue(null);

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mockedSignToken).not.toHaveBeenCalled();
  });

  it("returns 404 when the plan slug does not exist locally", async () => {
    installDb({ planRows: [], subscriptionRows: [] });

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("returns 500 when Paddle checkout creation fails", async () => {
    installDb({ planRows: [PLAN_ROW], subscriptionRows: [] });
    mockedCreateCheckout.mockRejectedValue(new Error("paddle down"));

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("returns 500 when Paddle omits the checkout URL", async () => {
    installDb({ planRows: [PLAN_ROW], subscriptionRows: [] });
    mockedCreateCheckout.mockResolvedValue({ id: "txn_001", status: "draft" });

    await expect(
      startCheckout({ organizationId: "org_001", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
  });
});

describe("cancelSubscriptionAtPeriodEnd", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedCancel.mockResolvedValue({ id: "sub_ps_1", status: "active" });
  });

  it("schedules a period-end cancellation with Paddle and audits the request", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [ACTIVE_SUB_ROW],
    });

    const result = await cancelSubscriptionAtPeriodEnd({
      organizationId: "org_001",
    });

    expect(mockedCancel).toHaveBeenCalledWith({
      subscriptionId: "sub_ps_1",
      effectiveFrom: "next_billing_period",
    });
    expect(result).toEqual({ success: true });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "billing.cancel_requested" }),
    );
  });

  it("returns 404 when no subscription exists", async () => {
    installDb({ planRows: [PLAN_ROW], subscriptionRows: [] });

    await expect(
      cancelSubscriptionAtPeriodEnd({ organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("returns 409 when the subscription is already canceled", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [{ ...ACTIVE_SUB_ROW, status: "canceled" }],
    });

    await expect(
      cancelSubscriptionAtPeriodEnd({ organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      cancelSubscriptionAtPeriodEnd({ organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("returns 500 when Paddle cancellation fails", async () => {
    installDb({
      planRows: [PLAN_ROW],
      subscriptionRows: [ACTIVE_SUB_ROW],
    });
    mockedCancel.mockRejectedValue(new Error("paddle down"));

    await expect(
      cancelSubscriptionAtPeriodEnd({ organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
