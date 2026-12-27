import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/db/schema", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    subscriptions: {
      id: "subscriptions",
      organizationId: "organizationId",
      planId: "planId",
      status: "status",
    },
    plans: {
      id: "plans",
      slug: "slug",
      features: "features",
      includedVolume: "includedVolume",
    },
  };
});

vi.mock("@/lib/provider-credentials", () => ({
  decryptCredentials: vi.fn(),
}));

vi.mock("@/lib/providers", () => ({
  getAdapter: vi.fn(),
}));

vi.mock("@/lib/routing", () => ({
  resolveRouting: vi.fn(),
  resolveProviderById: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createSendAttemptInternal: vi.fn(),
  updateProviderHealthInternal: vi.fn(),
  updateEmailMessageInternal: vi.fn(),
  incrementUsageInternal: vi.fn(),
  checkSuppressions: vi.fn(),
  isFromDomainRegistered: vi.fn(),
  claimMessageForProcessingInternal: vi.fn(),
  getCurrentUsageInternal: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  getOrgPlanLimits: vi.fn(),
  isUnlimited: vi.fn(),
}));

vi.mock("@/lib/webhooks/fan-out", () => ({
  buildProviderDownPayload: vi.fn(),
  publishEmailEvent: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { decryptCredentials } from "@/lib/provider-credentials";
import { getAdapter } from "@/lib/providers";
import { resolveRouting } from "@/lib/routing";
import {
  createSendAttemptInternal,
  updateProviderHealthInternal,
  updateEmailMessageInternal,
  incrementUsageInternal,
  checkSuppressions,
  isFromDomainRegistered,
  claimMessageForProcessingInternal,
  getCurrentUsageInternal,
} from "@/lib/services/db";
import { buildProviderDownPayload, publishEmailEvent } from "@/lib/webhooks/fan-out";
import { getOrgPlanLimits, isUnlimited } from "@/lib/plan-limits";
import { processMessage } from "@/lib/send-engine";
import { fakeResendApiKey } from "../../helpers/fake-keys";

const mockedGetDb = vi.mocked(getDb);
const mockedDecrypt = vi.mocked(decryptCredentials);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedResolveRouting = vi.mocked(resolveRouting);
const mockedClaim = vi.mocked(claimMessageForProcessingInternal);
const mockedDomain = vi.mocked(isFromDomainRegistered);
const mockedCreateSendAttempt = vi.mocked(createSendAttemptInternal);
const mockedUpdateProviderHealth = vi.mocked(updateProviderHealthInternal);
const mockedUpdateEmailMessage = vi.mocked(updateEmailMessageInternal);
const mockedCheckSuppressions = vi.mocked(checkSuppressions);
const mockedBuildDown = vi.mocked(buildProviderDownPayload);
const mockedPublishEvent = vi.mocked(publishEmailEvent);
const mockedGetCurrentUsageInternal = vi.mocked(getCurrentUsageInternal);
const mockedGetOrgPlanLimits = vi.mocked(getOrgPlanLimits);
const mockedIsUnlimited = vi.mocked(isUnlimited);

const MESSAGE = {
  id: "msg_001",
  organizationId: "org_001",
  apiKeyId: null,
  idempotencyKey: null,
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: JSON.stringify(["recipient@example.com"]),
  subject: "Test",
  htmlBody: "<h1>Hello</h1>",
  textBody: null,
  tag: null,
  status: "queued",
  scheduledAt: null,
  scheduleId: null,
  isTest: false,
  emailProviderId: null,
  finalProviderId: null,
  attemptCount: 0,
  totalCostMicros: "0",
  metadata: "{}",
  createdAt: new Date().toISOString(),
  completedAt: null,
};

const PROVIDER = {
  id: "ep_001",
  providerSlug: "resend",
  displayName: "Resend",
  encryptedCredentials: "enc_123",
  isEnabled: true,
  priority: 1,
  costOverrideMicros: null,
  catalogCostPerEmailMicros: "400",
  dailyLimit: null,
  monthlyLimit: null,
  health: {
    status: "healthy",
    consecutiveFailures: 0,
    lastFailureAt: null,
    lastSuccessAt: null,
    circuitOpenUntil: null,
  },
};

const FAKE_ADAPTER = {
  slug: "resend",
  displayName: "Resend",
  requiresOwnCredentials: false,
  send: vi.fn().mockResolvedValue({
    success: true,
    providerMessageId: "re_123",
    costMicros: "400",
    latencyMs: 120,
  }),
};

const SUCCESS_RESULT = {
  success: true,
  providerMessageId: "re_123",
  costMicros: "400",
  latencyMs: 120,
};

describe("processMessage provider.down trigger", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    // Mock DB chain
    const chain = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([MESSAGE]),
    };
    mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);

    mockedDecrypt.mockResolvedValue({ api_key: fakeResendApiKey("provider-down") });
    mockedGetAdapter.mockReturnValue(FAKE_ADAPTER);
    // FAKE_ADAPTER.send is already a vi.fn() mock, configure it:
    FAKE_ADAPTER.send.mockResolvedValue(SUCCESS_RESULT);
    mockedClaim.mockResolvedValue({ ...MESSAGE, status: "sending" });
    mockedDomain.mockResolvedValue(true);
    mockedCheckSuppressions.mockResolvedValue([]);

    // Mock plan limits and quota
    vi.mocked(getOrgPlanLimits).mockResolvedValue({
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
    });
    vi.mocked(isUnlimited).mockReturnValue(false);
    vi.mocked(getCurrentUsageInternal).mockResolvedValue({
      periodStart: new Date().toISOString(),
      periodEnd: new Date().toISOString(),
      emailsSent: 0,
      totalCostMicros: "0",
      planIncludedVolume: 10000,
      overageCount: 0,
    });
    mockedBuildDown.mockImplementation(async (input) => ({
      id: `evt_${input.providerId}`,
      type: "provider.down",
      createdAt: input.occurredAt,
      data: {
        organizationId: input.organizationId,
        providerId: input.providerId,
        providerSlug: input.providerSlug,
        status: input.status,
        consecutiveFailures: input.consecutiveFailures,
        circuitOpenUntil: input.circuitOpenUntil,
      },
    }));
    vi.mocked(publishEmailEvent).mockResolvedValue(true);
  });

  it("publishes provider.down when a transient failure trips the circuit to down", async () => {
    const PROVIDER_DOWN = {
      ...PROVIDER,
      health: {
        status: "healthy",
        consecutiveFailures: 4,
        lastFailureAt: new Date(Date.now() - 60_000).toISOString(),
        lastSuccessAt: new Date(Date.now() - 60_000).toISOString(),
        circuitOpenUntil: null,
      },
    };
    mockedResolveRouting.mockResolvedValue([PROVIDER_DOWN]);
    FAKE_ADAPTER.send.mockResolvedValue({
      success: false,
      errorCode: "HTTP_500",
      errorMessage: "Internal server error",
    });

    await processMessage("msg_001");

    // Should have published provider.down event
    expect(publishEmailEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "provider.down",
        data: expect.objectContaining({
          providerSlug: "resend",
          status: "down",
          consecutiveFailures: 5,
        }),
      }),
    );
    expect(publishEmailEvent).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the provider was already down", async () => {
    const PROVIDER_ALREADY_DOWN = {
      ...PROVIDER,
      health: {
        status: "down",
        consecutiveFailures: 5,
        lastFailureAt: new Date(Date.now() - 60_000).toISOString(),
        lastSuccessAt: new Date(Date.now() - 60_000).toISOString(),
        circuitOpenUntil: new Date(Date.now() - 60_000).toISOString(),
      },
    };
    mockedResolveRouting.mockResolvedValue([PROVIDER_ALREADY_DOWN]);
    FAKE_ADAPTER.send.mockResolvedValue({
      success: false,
      errorCode: "HTTP_500",
      errorMessage: "Internal server error",
    });

    await processMessage("msg_001");

    // Should NOT publish provider.down again (already down)
    expect(publishEmailEvent).not.toHaveBeenCalled();
  });

  it("stays silent on rate_limited failures", async () => {
    mockedResolveRouting.mockResolvedValue([PROVIDER]);
    FAKE_ADAPTER.send.mockResolvedValue({
      success: false,
      errorCode: "rate_limited",
      errorMessage: "Rate limited",
    });

    await processMessage("msg_001");

    expect(publishEmailEvent).not.toHaveBeenCalled();
  });

  it("stays silent on permanent_4xx failures", async () => {
    mockedResolveRouting.mockResolvedValue([PROVIDER]);
    FAKE_ADAPTER.send.mockResolvedValue({
      success: false,
      errorCode: "permanent_4xx",
      errorMessage: "Bad request",
    });

    await processMessage("msg_001");

    expect(publishEmailEvent).not.toHaveBeenCalled();
  });

  it("keeps the failure outcome when publishing provider.down rejects", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const PROVIDER_DOWN = {
        ...PROVIDER,
        health: {
          status: "healthy",
          consecutiveFailures: 4,
          lastFailureAt: new Date(Date.now() - 60_000).toISOString(),
          lastSuccessAt: new Date(Date.now() - 60_000).toISOString(),
          circuitOpenUntil: null,
        },
      };
      mockedResolveRouting.mockResolvedValue([PROVIDER_DOWN]);
      FAKE_ADAPTER.send.mockResolvedValue({
        success: false,
        errorCode: "HTTP_500",
        errorMessage: "Internal server error",
      });
      mockedPublishEvent.mockRejectedValue(new Error("queue unavailable"));

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.failures?.[0]?.errorCode).toBe("HTTP_500");
      expect(mockedPublishEvent).toHaveBeenCalledTimes(1);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "all_providers_failed" }),
      );
      const logs = errorSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
      );
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: "error",
          event: "send-engine.provider_down_publish_failed",
          providerId: "ep_001",
          error: expect.objectContaining({ message: "queue unavailable" }),
        }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});
