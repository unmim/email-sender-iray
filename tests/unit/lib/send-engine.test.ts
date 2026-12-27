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
  createEmailMessageInternal: vi.fn(),
  createProviderEventInternal: vi.fn(),
  createSuppressionInternal: vi.fn(),
  isFromDomainRegistered: vi.fn(),
  claimMessageForProcessingInternal: vi.fn(),
  getCurrentUsageInternal: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  getOrgPlanLimits: vi.fn(),
  isUnlimited: vi.fn(),
}));

vi.mock("@/lib/provider-quota", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/provider-quota")>();
  return {
    ...actual,
    buildProviderQuotaWindows: vi.fn(),
    releaseProviderQuota: vi.fn(),
    reserveProviderQuota: vi.fn(),
  };
});

import { getDb } from "@/lib/db/db";
import { decryptCredentials } from "@/lib/provider-credentials";
import { getAdapter } from "@/lib/providers";
import { resolveRouting, resolveProviderById } from "@/lib/routing";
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
import { getOrgPlanLimits, isUnlimited } from "@/lib/plan-limits";
import {
  buildProviderQuotaWindows,
  releaseProviderQuota,
  reserveProviderQuota,
} from "@/lib/provider-quota";
import { processMessage } from "@/lib/send-engine";
import type { EmailProviderWithHealth, ProviderAdapter } from "@/lib/providers/types";
import { fakeResendApiKey } from "../../helpers/fake-keys";

const mockedGetDb = vi.mocked(getDb);
const mockedDecryptCredentials = vi.mocked(decryptCredentials);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedResolveRouting = vi.mocked(resolveRouting);
const mockedResolveProviderById = vi.mocked(resolveProviderById);
const mockedCreateSendAttempt = vi.mocked(createSendAttemptInternal);
const mockedUpdateProviderHealth = vi.mocked(updateProviderHealthInternal);
const mockedUpdateEmailMessage = vi.mocked(updateEmailMessageInternal);
const mockedIncrementUsage = vi.mocked(incrementUsageInternal);
const mockedCheckSuppressions = vi.mocked(checkSuppressions);
const mockedIsFromDomainRegistered = vi.mocked(isFromDomainRegistered);
const mockedClaimMessage = vi.mocked(claimMessageForProcessingInternal);
const mockedGetCurrentUsageInternal = vi.mocked(getCurrentUsageInternal);
const mockedGetOrgPlanLimits = vi.mocked(getOrgPlanLimits);
const mockedIsUnlimited = vi.mocked(isUnlimited);
const mockedBuildQuotaWindows = vi.mocked(buildProviderQuotaWindows);
const mockedReserveQuota = vi.mocked(reserveProviderQuota);
const mockedReleaseQuota = vi.mocked(releaseProviderQuota);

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

const FORCED_PROVIDER = {
  id: "ep_forced",
  providerSlug: "resend",
  displayName: "Forced Provider",
  encryptedCredentials: "enc_123",
  isEnabled: true,
  priority: 1,
  costOverrideMicros: null,
  catalogCostPerEmailMicros: null,
  dailyLimit: null,
  monthlyLimit: null,
  health: {
    status: "down",
    consecutiveFailures: 5,
    lastFailureAt: new Date().toISOString(),
    lastSuccessAt: null,
    circuitOpenUntil: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  },
};

const ROUTED_PROVIDER = {
  id: "ep_routed",
  providerSlug: "resend",
  displayName: "Routed Provider",
  encryptedCredentials: "enc_456",
  isEnabled: true,
  priority: 10,
  costOverrideMicros: null,
  catalogCostPerEmailMicros: null,
  dailyLimit: null,
  monthlyLimit: null,
  health: null,
};

const SUCCESS_RESULT = {
  success: true,
  providerMessageId: "provider_msg_123",
  costMicros: "400",
  latencyMs: 120,
};

const FAKE_ADAPTER: ProviderAdapter = {
  slug: "resend",
  displayName: "Resend",
  send: vi.fn(),
};

const LIMITED_PROVIDER = {
  ...ROUTED_PROVIDER,
  id: "ep_limited",
  displayName: "Limited Provider",
  priority: 5,
  dailyLimit: 3,
};

const SECOND_PROVIDER = {
  ...ROUTED_PROVIDER,
  id: "ep_second",
  displayName: "Second Provider",
  priority: 20,
  dailyLimit: 10,
};

const DAY_WINDOW = {
  key: "provider-quota:org_001:ep_limited:day:20000",
  windowStart: 20000,
  expiresAt: 20001 * 86400,
  limit: 3,
  window: "day" as const,
};

const DENIAL = {
  allowed: false as const,
  window: "day" as const,
  used: 3,
  limit: 3,
  resetsAt: "2026-11-07T00:00:00.000Z",
};

function limitedWindows(input: { dailyLimit: number | null; monthlyLimit: number | null }) {
  return input.dailyLimit === null ? { day: null, month: null } : { day: DAY_WINDOW, month: null };
}

function mockMessageDb(rows: Record<string, unknown>[] = [MESSAGE]): void {
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

describe("processMessage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockMessageDb();
    mockedClaimMessage.mockResolvedValue({ ...MESSAGE, status: "sending" });
    mockedIsFromDomainRegistered.mockResolvedValue(true);
    mockedCheckSuppressions.mockResolvedValue([]);
    mockedDecryptCredentials.mockResolvedValue({ api_key: fakeResendApiKey("send-engine") });
    mockedGetAdapter.mockReturnValue(FAKE_ADAPTER);
    (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue(SUCCESS_RESULT);
    mockedCreateSendAttempt.mockResolvedValue({} as never);
    mockedUpdateProviderHealth.mockResolvedValue({} as never);
    mockedUpdateEmailMessage.mockResolvedValue(MESSAGE);
    mockedGetOrgPlanLimits.mockResolvedValue({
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
    mockedIsUnlimited.mockReturnValue(false);
    mockedBuildQuotaWindows.mockReturnValue({ day: null, month: null });
    mockedReserveQuota.mockResolvedValue({ allowed: true, windows: [] });
    mockedReleaseQuota.mockResolvedValue(undefined);
    mockedGetCurrentUsageInternal.mockResolvedValue({
      periodStart: new Date().toISOString(),
      periodEnd: new Date().toISOString(),
      emailsSent: 0,
      totalCostMicros: "0",
      planIncludedVolume: 10000,
      overageCount: 0,
    });
  });

  it("uses resolveRouting when no options are provided", async () => {
    mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

    const result = await processMessage("msg_001");

    expect(mockedResolveRouting).toHaveBeenCalledWith("org_001", {
      fromAddress: "sender@esiray.test",
      tag: null,
    });
    expect(mockedResolveProviderById).not.toHaveBeenCalled();
    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe("ep_routed");
  });

  it("bypasses routing and the circuit breaker when forceProviderId is set", async () => {
    mockedResolveProviderById.mockResolvedValue(FORCED_PROVIDER);

    const result = await processMessage("msg_001", {
      forceProviderId: "ep_forced",
    });

    expect(mockedResolveProviderById).toHaveBeenCalledWith("org_001", "ep_forced");
    expect(mockedResolveRouting).not.toHaveBeenCalled();
    expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe("ep_forced");
    expect(result.providerMessageId).toBe("provider_msg_123");
    expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
  });

  it("records the send attempt against the forced provider", async () => {
    mockedResolveProviderById.mockResolvedValue(FORCED_PROVIDER);

    await processMessage("msg_001", { forceProviderId: "ep_forced" });

    expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        emailMessageId: "msg_001",
        emailProviderId: "ep_forced",
        attemptNumber: 1,
        status: "success",
        providerMessageId: "provider_msg_123",
      }),
    );
    expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
      "ep_forced",
      expect.objectContaining({ status: "healthy", consecutiveFailures: 0 }),
    );
  });

  it("marks the message all_providers_failed when the forced provider is unknown", async () => {
    mockedResolveProviderById.mockResolvedValue(null);

    const result = await processMessage("msg_001", { forceProviderId: "ep_ghost" });

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe("Email provider not found in this organization");
    expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
      "msg_001",
      expect.objectContaining({ status: "all_providers_failed" }),
    );
    expect(mockedIncrementUsage).not.toHaveBeenCalled();
  });

  it("refuses to send through a pinned provider that was disabled", async () => {
    mockedResolveProviderById.mockResolvedValue({
      ...FORCED_PROVIDER,
      isEnabled: false,
    });

    const result = await processMessage("msg_001", { forceProviderId: "ep_forced" });

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe("The selected email provider is disabled");
    expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
    expect(mockedIncrementUsage).not.toHaveBeenCalled();
  });

  it("uses the provider pinned on the message instead of routing", async () => {
    mockedResolveProviderById.mockResolvedValue(FORCED_PROVIDER);
    mockedClaimMessage.mockResolvedValue({ ...MESSAGE, emailProviderId: "ep_pinned" });

    const result = await processMessage("msg_001");

    expect(mockedResolveProviderById).toHaveBeenCalledWith("org_001", "ep_pinned");
    expect(mockedResolveRouting).not.toHaveBeenCalled();
    expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe("ep_forced");
  });

  it("fails the message when the provider pinned on it no longer exists", async () => {
    mockedResolveProviderById.mockResolvedValue(null);
    mockedClaimMessage.mockResolvedValue({ ...MESSAGE, emailProviderId: "ep_removed" });

    const result = await processMessage("msg_001");

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe("Email provider not found in this organization");
    expect(mockedResolveRouting).not.toHaveBeenCalled();
  });

  it("prefers an explicit provider option over the provider pinned on the message", async () => {
    mockedResolveProviderById.mockResolvedValue(FORCED_PROVIDER);
    mockedClaimMessage.mockResolvedValue({ ...MESSAGE, emailProviderId: "ep_pinned" });

    await processMessage("msg_001", { forceProviderId: "ep_explicit" });

    expect(mockedResolveProviderById).toHaveBeenCalledWith("org_001", "ep_explicit");
    expect(mockedResolveProviderById).not.toHaveBeenCalledWith("org_001", "ep_pinned");
  });

  it("explains when routing resolves no providers", async () => {
    mockedResolveRouting.mockResolvedValue([]);

    const result = await processMessage("msg_001");

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toContain("No email providers available");
    expect(result.failures).toBeUndefined();
  });

  it("returns aggregated failure diagnostics when every provider fails", async () => {
    mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
    (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      errorCode: "application_error",
      errorMessage: "HTTP 401: Unauthenticated",
      costMicros: "400",
      latencyMs: 100,
    });

    const result = await processMessage("msg_001");

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe(
      "All providers failed — resend (Routed Provider): application_error — HTTP 401: Unauthenticated",
    );
    expect(result.providerId).toBeUndefined();
    expect(result.providerSlug).toBeUndefined();
    expect(result.providerMessageId).toBeUndefined();
    expect(result.costMicros).toBe("0");
    expect(result.errorCode).toBeUndefined();
    expect(result.skippedRecipients).toBeUndefined();
    expect(result.failures).toHaveLength(1);
    expect(result.failures?.[0]).toMatchObject({
      providerId: "ep_routed",
      providerName: "Routed Provider",
      providerSlug: "resend",
      errorCode: "application_error",
      errorMessage: "HTTP 401: Unauthenticated",
    });
    expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        errorCode: "application_error",
        errorMessage: "HTTP 401: Unauthenticated",
      }),
    );
    expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
      "msg_001",
      expect.objectContaining({
        status: "all_providers_failed",
        finalProviderId: null,
        attemptCount: 1,
        totalCostMicros: "0",
        completedAt: expect.any(String),
      }),
    );
    expect(mockedIncrementUsage).not.toHaveBeenCalled();
  });

  it("joins multiple failure diagnostics with a separator", async () => {
    const first = { ...ROUTED_PROVIDER, id: "ep_first", displayName: "First" };
    const second = { ...ROUTED_PROVIDER, id: "ep_second", displayName: "Second" };
    mockedResolveRouting.mockResolvedValue([first, second]);
    (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        success: false,
        errorCode: "HTTP_500",
        errorMessage: "first failed",
      })
      .mockResolvedValueOnce({
        success: false,
        errorCode: "HTTP_500",
        errorMessage: "second failed",
      });

    const result = await processMessage("msg_001");

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe(
      "All providers failed — resend (First): HTTP_500 — first failed; resend (Second): HTTP_500 — second failed",
    );
    expect(result.failures).toHaveLength(2);
  });

  it("surfaces credential decryption failures in diagnostics", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedDecryptCredentials.mockRejectedValue(new Error("Malformed ciphertext"));

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.error).toBe(
        "All providers failed — resend (Routed Provider): CREDENTIALS_ERROR — Malformed ciphertext",
      );
      expect(result.failures?.[0]).toEqual({
        providerId: "ep_routed",
        providerName: "Routed Provider",
        providerSlug: "resend",
        errorCode: "CREDENTIALS_ERROR",
        errorMessage: "Malformed ciphertext",
      });
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptNumber: 1,
          status: "failed",
          errorCode: "CREDENTIALS_ERROR",
          errorMessage: "Malformed ciphertext",
          costMicros: "0",
        }),
      );
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({
          status: "all_providers_failed",
          finalProviderId: null,
          attemptCount: 1,
          totalCostMicros: "0",
        }),
      );
      const logs = errorSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
      );
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: "error",
          event: "send-engine.credentials_decrypt_failed",
          providerId: "ep_routed",
        }),
      );
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("records the measured latency of a pre-send failure attempt", async () => {
    mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
    let fakeNow = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      mockedDecryptCredentials.mockImplementation(async () => {
        fakeNow += 500;
        throw new Error("Malformed ciphertext");
      });

      const result = await processMessage("msg_001");

      expect(result.latencyMs).toBe(500);
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptNumber: 1,
          latencyMs: 500,
        }),
      );
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ attemptCount: 1 }),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("sums measured latency across multiple provider attempts", async () => {
    const first = { ...ROUTED_PROVIDER, id: "ep_first" };
    const second = { ...ROUTED_PROVIDER, id: "ep_second" };
    mockedResolveRouting.mockResolvedValue([first, second]);
    let fakeNow = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockImplementationOnce(async () => {
          fakeNow += 100;
          return { success: false, errorCode: "HTTP_500", errorMessage: "temporary failure" };
        })
        .mockImplementationOnce(async () => {
          fakeNow += 250;
          return SUCCESS_RESULT;
        });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.providerId).toBe("ep_second");
      expect(result.latencyMs).toBe(350);
      expect(mockedCreateSendAttempt).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ attemptNumber: 1, latencyMs: 100 }),
      );
      expect(mockedCreateSendAttempt).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ attemptNumber: 2, latencyMs: 250 }),
      );
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "delivered", attemptCount: 2 }),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("surfaces adapter exceptions as ADAPTER_ERROR failures", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fetch failed"));

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.error).toContain("ADAPTER_ERROR");
      expect(result.error).toContain("fetch failed");
      expect(result.failures?.[0]).toMatchObject({
        providerId: "ep_routed",
        providerName: "Routed Provider",
        providerSlug: "resend",
        errorCode: "ADAPTER_ERROR",
        errorMessage: "fetch failed",
      });
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
      const logs = errorSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
      );
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: "error",
          event: "send-engine.adapter_threw",
          providerId: "ep_routed",
          providerSlug: "resend",
          error: expect.objectContaining({ message: "fetch failed" }),
        }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("reports circuit-open providers as skipped failures", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mockedResolveRouting.mockResolvedValue([FORCED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      expect(result.error).toContain("CIRCUIT_OPEN");
      expect(result.failures?.[0]).toEqual({
        providerId: "ep_forced",
        providerName: "Forced Provider",
        providerSlug: "resend",
        errorCode: "CIRCUIT_OPEN",
        errorMessage:
          "Circuit breaker is open — provider temporarily skipped after repeated failures",
      });
      const logs = warnSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
      );
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: "warn",
          event: "send-engine.circuit_open",
          providerId: "ep_forced",
        }),
      );
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does not include failure diagnostics on a delivered message", async () => {
    mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

    const result = await processMessage("msg_001");

    expect(result.status).toBe("delivered");
    expect(result.error).toBeUndefined();
    expect(result.failures).toBeUndefined();
  });

  describe("monthly send volume", () => {
    it("fails the send without contacting a provider when the included volume is exhausted", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedGetCurrentUsageInternal.mockResolvedValue({
        periodStart: "2026-11-01T00:00:00.000Z",
        periodEnd: "2026-11-30T23:59:59.999Z",
        emailsSent: 10000,
        totalCostMicros: "0",
        planIncludedVolume: 10000,
        overageCount: 0,
      });

      const result = await processMessage("msg_001");

      const quotaMessage = "Monthly send quota exhausted — upgrade your plan to send more emails";
      expect(result.status).toBe("failed");
      expect(result.error).toBe(quotaMessage);
      expect(result.failures).toEqual([
        {
          providerId: "",
          providerName: "ESIray",
          providerSlug: "esiray",
          errorCode: "QUOTA_EXCEEDED",
          errorMessage: quotaMessage,
        },
      ]);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith("msg_001", {
        status: "failed",
        completedAt: expect.any(String),
      });
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith({
        emailMessageId: "msg_001",
        emailProviderId: null,
        attemptNumber: 1,
        status: "failed",
        errorCode: "QUOTA_EXCEEDED",
        errorMessage: quotaMessage,
      });
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });

    it("applies the volume cap without consulting the plan's feature limits", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedGetCurrentUsageInternal.mockResolvedValue({
        periodStart: "2026-11-01T00:00:00.000Z",
        periodEnd: "2026-11-30T23:59:59.999Z",
        emailsSent: 10000000,
        totalCostMicros: "0",
        planIncludedVolume: 10000000,
        overageCount: 0,
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("failed");
      expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
    });

    it("sends when the organization has no usage record yet", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedGetCurrentUsageInternal.mockResolvedValue(null);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
    });

    it("counts the volume per recipient, not per message", async () => {
      const recipients = Array.from({ length: 50 }, (_, index) => `recipient${index}@example.com`);
      mockMessageDb([{ ...MESSAGE, toAddresses: JSON.stringify(recipients) }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(recipients),
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedGetCurrentUsageInternal.mockResolvedValue({
        periodStart: "2026-11-01T00:00:00.000Z",
        periodEnd: "2026-11-30T23:59:59.999Z",
        emailsSent: 9960,
        totalCostMicros: "0",
        planIncludedVolume: 10000,
        overageCount: 0,
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("failed");
      expect(result.error).toContain("quota exhausted");
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
    });

    it("sends when the remaining volume still covers every recipient", async () => {
      const recipients = Array.from({ length: 50 }, (_, index) => `recipient${index}@example.com`);
      mockMessageDb([{ ...MESSAGE, toAddresses: JSON.stringify(recipients) }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(recipients),
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedGetCurrentUsageInternal.mockResolvedValue({
        periodStart: "2026-11-01T00:00:00.000Z",
        periodEnd: "2026-11-30T23:59:59.999Z",
        emailsSent: 9950,
        totalCostMicros: "0",
        planIncludedVolume: 10000,
        overageCount: 0,
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
    });
  });

  describe("per-provider cost tracking", () => {
    const OVERRIDDEN_PROVIDER = {
      ...ROUTED_PROVIDER,
      costOverrideMicros: "700",
      catalogCostPerEmailMicros: "400",
    };

    const CATALOG_PRICED_PROVIDER = {
      ...ROUTED_PROVIDER,
      catalogCostPerEmailMicros: "400",
    };

    it("uses the connection override over the catalog list price and the adapter estimate", async () => {
      mockedResolveRouting.mockResolvedValue([OVERRIDDEN_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          emailProviderId: OVERRIDDEN_PROVIDER.id,
          costMicros: "700",
        }),
      );
      expect(result.costMicros).toBe("700");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "700", 1);
    });

    it("uses the catalog list price when the connection has no override", async () => {
      mockedResolveRouting.mockResolvedValue([CATALOG_PRICED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...SUCCESS_RESULT,
        costMicros: "250",
      });

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("400");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("still records the catalog list price when the adapter reports no cost", async () => {
      mockedResolveRouting.mockResolvedValue([CATALOG_PRICED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...SUCCESS_RESULT,
        costMicros: undefined,
      });

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("400");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("falls back to the adapter cost when neither the override nor the catalog price is known", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("400");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("ignores an unusable override and falls back to the catalog list price", async () => {
      mockedResolveRouting.mockResolvedValue([
        {
          ...ROUTED_PROVIDER,
          costOverrideMicros: "not-a-number",
          catalogCostPerEmailMicros: "400",
        },
      ]);

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("400");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("records an unknown cost when no source reports a price", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...SUCCESS_RESULT,
        costMicros: undefined,
      });

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("0");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "0", 1);
    });

    it("records only the successful attempt's cost when an earlier attempt failed", async () => {
      const failingProvider = {
        ...ROUTED_PROVIDER,
        id: "ep_failing",
        catalogCostPerEmailMicros: "250",
      };
      const winningProvider = {
        ...ROUTED_PROVIDER,
        id: "ep_winning",
        catalogCostPerEmailMicros: "700",
      };
      mockedResolveRouting.mockResolvedValue([failingProvider, winningProvider]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "application_error",
          errorMessage: "HTTP 500: boom",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({ emailProviderId: "ep_failing", costMicros: "250" }),
      );
      expect(result.costMicros).toBe("700");
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "700", 1);
    });

    it("keeps the ambiguous attempt's estimate on the message", async () => {
      mockedResolveRouting.mockResolvedValue([CATALOG_PRICED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "TIMEOUT",
        errorMessage: "connection reset",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(result.costMicros).toBe("400");
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });

    it("scales the estimate to the number of recipients", async () => {
      const recipients = ["one@example.com", "two@example.com", "three@example.com"];
      mockMessageDb([{ ...MESSAGE, toAddresses: JSON.stringify(recipients) }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(recipients),
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([CATALOG_PRICED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.costMicros).toBe("1200");
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({ costMicros: "1200" }),
      );
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "1200", 3);
    });
  });

  describe("state guards", () => {
    it("throws when the message does not exist", async () => {
      mockMessageDb([]);

      await expect(processMessage("msg_ghost")).rejects.toThrow("Message msg_ghost not found");
      expect(mockedResolveRouting).not.toHaveBeenCalled();
    });

    it("returns the stored status for messages that are not queued or scheduled", async () => {
      mockMessageDb([{ ...MESSAGE, status: "delivered" }]);

      const result = await processMessage("msg_001");

      expect(result).toEqual({ status: "delivered" });
      expect(mockedResolveRouting).not.toHaveBeenCalled();
      expect(mockedCheckSuppressions).not.toHaveBeenCalled();
    });

    it("processes a scheduled message whose send time has arrived", async () => {
      const past = new Date(Date.now() - 60_000).toISOString();
      mockMessageDb([{ ...MESSAGE, status: "scheduled", scheduledAt: past }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        status: "sending",
        scheduledAt: past,
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
    });

    it("processes a scheduled message exactly at its send time", async () => {
      const sendTime = new Date("2026-12-01T10:00:00.000Z");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(sendTime);
      try {
        mockMessageDb([{ ...MESSAGE, status: "scheduled", scheduledAt: sendTime.toISOString() }]);
        mockedClaimMessage.mockResolvedValue({
          ...MESSAGE,
          status: "sending",
          scheduledAt: sendTime.toISOString(),
        });
        mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not process a message scheduled for the future", async () => {
      mockMessageDb([
        {
          ...MESSAGE,
          scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ]);

      const result = await processMessage("msg_001");

      expect(result).toEqual({ status: "scheduled" });
      expect(mockedResolveRouting).not.toHaveBeenCalled();
      expect(mockedClaimMessage).not.toHaveBeenCalled();
    });
  });

  describe("processing claim", () => {
    it("does not double-process when another invocation already claimed the message", async () => {
      mockedClaimMessage.mockResolvedValue(null);

      const result = await processMessage("msg_001");

      expect(result).toEqual({ status: "queued" });
      expect(mockedResolveRouting).not.toHaveBeenCalled();
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });
  });

  describe("from-domain authorization", () => {
    it("fails the send with a clear error when the sender domain is not registered", async () => {
      mockedIsFromDomainRegistered.mockResolvedValue(false);

      const result = await processMessage("msg_001");

      const errorMessage =
        "Sender domain 'esiray.test' is not registered for this organization. " +
        "Register it under Dashboard → Sending Domains before sending.";
      expect(result.status).toBe("failed");
      expect(result.error).toBe(errorMessage);
      expect(result.failures).toEqual([
        {
          providerId: "",
          providerName: "ESIray",
          providerSlug: "esiray",
          errorCode: "FROM_DOMAIN_NOT_REGISTERED",
          errorMessage,
        },
      ]);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith("msg_001", {
        status: "failed",
        completedAt: expect.any(String),
      });
      expect(mockedResolveRouting).not.toHaveBeenCalled();
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith({
        emailMessageId: "msg_001",
        emailProviderId: null,
        attemptNumber: 1,
        status: "failed",
        errorCode: "FROM_DOMAIN_NOT_REGISTERED",
        errorMessage,
      });
    });

    it("names the whole sender address when it has no domain part", async () => {
      mockMessageDb([{ ...MESSAGE, fromAddress: "not-an-email" }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        fromAddress: "not-an-email",
        status: "sending",
      });
      mockedIsFromDomainRegistered.mockResolvedValue(false);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("failed");
      expect(result.error).toContain("Sender domain 'not-an-email' is not registered");
    });
  });

  describe("test sends are never billed", () => {
    it("skips the usage increment for isTest messages even when delivered", async () => {
      mockMessageDb([{ ...MESSAGE, isTest: true }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        isTest: true,
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });
  });

  describe("failure classification", () => {
    it("punishes the breaker and fails over on transient failures (HTTP 500)", async () => {
      const failing = { ...ROUTED_PROVIDER, id: "ep_flaky" };
      const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
      mockedResolveRouting.mockResolvedValue([failing, backup]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "HTTP_500",
          errorMessage: "Internal server error",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_flaky",
        expect.objectContaining({ consecutiveFailures: 1 }),
      );
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_backup",
        expect.objectContaining({ status: "healthy" }),
      );
    });

    it("fails over on provider rate limits without punishing the breaker", async () => {
      const limited = { ...ROUTED_PROVIDER, id: "ep_limited" };
      const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
      mockedResolveRouting.mockResolvedValue([limited, backup]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "HTTP_429",
          errorMessage: "Rate limit exceeded",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledTimes(1);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_backup",
        expect.objectContaining({ status: "healthy" }),
      );
    });

    it("fails fast on permanent 4xx rejections without punishing the breaker", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "HTTP_422",
        errorMessage: "Sender domain not verified",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(result.failures).toHaveLength(1);
      expect(result.error).toContain("HTTP_422");
      expect(mockedUpdateProviderHealth).not.toHaveBeenCalled();
    });

    it("fails over without punishing the breaker on Resend auth rejections (invalid_api_key)", async () => {
      const misconfigured = { ...ROUTED_PROVIDER, id: "ep_mis" };
      const healthy = { ...ROUTED_PROVIDER, id: "ep_healthy" };
      mockedResolveRouting.mockResolvedValue([misconfigured, healthy]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "invalid_api_key",
          errorMessage: "HTTP 403: The provided API key is invalid",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledTimes(1);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_healthy",
        expect.objectContaining({ status: "healthy", consecutiveFailures: 0 }),
      );
    });

    it("fails over without punishing the breaker on every documented Resend auth code", async () => {
      const authCodes = [
        "missing_api_key",
        "restricted_api_key",
        "invalid_api_key",
        "suspended_api_key",
        "invalid_permission",
      ] as const;
      const first = { ...ROUTED_PROVIDER, id: "ep_auth" };
      mockedResolveRouting.mockResolvedValue([first]);

      for (const errorCode of authCodes) {
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
          success: false,
          errorCode,
          errorMessage: `HTTP 401/403: ${errorCode}`,
        });
        const result = await processMessage("msg_001");
        expect(result.status).toBe("all_providers_failed");
        expect(mockedUpdateProviderHealth).not.toHaveBeenCalled();
        vi.clearAllMocks();
        mockedUpdateEmailMessage.mockResolvedValue(MESSAGE);
      }
    });

    it("fails over without punishing the breaker on Brevo auth and account-validation rejections", async () => {
      const authCodes = [
        "unauthorized",
        "permission_denied",
        "reseller_permission_denied",
        "account_under_validation",
      ] as const;
      const first = { ...ROUTED_PROVIDER, id: "ep_auth" };
      mockedResolveRouting.mockResolvedValue([first]);

      for (const errorCode of authCodes) {
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
          success: false,
          errorCode,
          errorMessage: `HTTP 401/403: ${errorCode}`,
        });
        const result = await processMessage("msg_001");
        expect(result.status).toBe("all_providers_failed");
        expect(mockedUpdateProviderHealth).not.toHaveBeenCalled();
        vi.clearAllMocks();
        mockedUpdateEmailMessage.mockResolvedValue(MESSAGE);
      }
    });

    it("fails over instead of failing fast on HTTP_401 (auth is provider-specific)", async () => {
      const badCreds = { ...ROUTED_PROVIDER, id: "ep_badcreds" };
      const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
      mockedResolveRouting.mockResolvedValue([badCreds, backup]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "HTTP_401",
          errorMessage: "HTTP 401: Unauthenticated",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledTimes(1);
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_backup",
        expect.objectContaining({ consecutiveFailures: 0, status: "healthy" }),
      );
    });

    it("fails over without punishing the breaker on quota and credit exhaustion", async () => {
      const quota = { ...ROUTED_PROVIDER, id: "ep_quota" };
      const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
      mockedResolveRouting.mockResolvedValue([quota, backup]);

      for (const errorCode of [
        "daily_quota_exceeded",
        "monthly_quota_exceeded",
        "not_enough_credits",
      ]) {
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockClear()
          .mockResolvedValueOnce({
            success: false,
            errorCode: errorCode as string,
            errorMessage: "HTTP 429/402: quota",
          })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");
        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
        expect(mockedUpdateProviderHealth).toHaveBeenCalledTimes(1);
        vi.clearAllMocks();
      }
    });

    it("keeps treating unrecognized body-named errors as transient (breaker punished)", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_one" };
      mockedResolveRouting.mockResolvedValue([first]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "application_error",
        errorMessage: "HTTP 500: Application error",
      });

      await processMessage("msg_001");

      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_one",
        expect.objectContaining({ consecutiveFailures: 1 }),
      );
    });

    it.each(["XHTTP_200", "HTTP_2000"])(
      "does not treat %s as a confirmed 2xx acceptance",
      async (errorCode) => {
        const first = { ...ROUTED_PROVIDER, id: "ep_first" };
        const second = { ...ROUTED_PROVIDER, id: "ep_second" };
        mockedResolveRouting.mockResolvedValue([first, second]);
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockResolvedValueOnce({ success: false, errorCode, errorMessage: "odd code" })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
        expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
          "ep_first",
          expect.objectContaining({ consecutiveFailures: 1 }),
        );
      },
    );

    it.each(["XHTTP_400", "HTTP_4000"])(
      "does not treat %s as a permanent 4xx rejection",
      async (errorCode) => {
        const first = { ...ROUTED_PROVIDER, id: "ep_first" };
        const second = { ...ROUTED_PROVIDER, id: "ep_second" };
        mockedResolveRouting.mockResolvedValue([first, second]);
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockResolvedValueOnce({ success: false, errorCode, errorMessage: "odd code" })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      },
    );

    it("fails over without punishing the breaker when the error code has no rate-limit separator", async () => {
      mockedResolveRouting.mockResolvedValue([{ ...ROUTED_PROVIDER, id: "ep_rate" }]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "ratelimit_exceeded",
        errorMessage: "HTTP 429: too many requests",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(mockedUpdateProviderHealth).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });
  });

  describe("ambiguous outcomes (no blind failover)", () => {
    it("does not fail over to another provider after a provider timeout", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "TIMEOUT",
        errorMessage: "Request to Resend timed out after 10 seconds",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "pending_reconciliation" }),
      );
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "timeout",
          errorCode: "TIMEOUT",
        }),
      );
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });

    it("does not fail over when a provider response is lost after a possible acceptance", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "REQUEST_FAILED",
        errorMessage: "fetch failed",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "pending_reconciliation" }),
      );
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "timeout",
          errorCode: "REQUEST_FAILED",
        }),
      );
    });

    it("does not fail over when a provider 2xx acceptance could not be confirmed (INVALID_RESPONSE)", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "INVALID_RESPONSE",
        errorMessage: "Mailgun response did not contain an id",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "pending_reconciliation" }),
      );
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "timeout",
          errorCode: "INVALID_RESPONSE",
        }),
      );
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_first",
        expect.objectContaining({ consecutiveFailures: 1 }),
      );
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
    });

    it("does not fail over when a 2xx-derived failure code cannot prove rejection (HTTP_200)", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "HTTP_200",
        errorMessage: "HTTP 200: response could not be confirmed",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(result.error).toContain("Send outcome unknown");
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "pending_reconciliation" }),
      );
    });

    it("still punishes the circuit breaker on an ambiguous outcome", async () => {
      mockedResolveRouting.mockResolvedValue([{ ...ROUTED_PROVIDER, id: "ep_first" }]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "TIMEOUT",
        errorMessage: "Request to Resend timed out after 10 seconds",
      });

      await processMessage("msg_001");

      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_first",
        expect.objectContaining({ consecutiveFailures: 1 }),
      );
    });

    it("stops the provider chain at the ambiguous attempt after an earlier definitive failure", async () => {
      const failing = { ...ROUTED_PROVIDER, id: "ep_flaky" };
      const slow = { ...ROUTED_PROVIDER, id: "ep_slow" };
      const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
      mockedResolveRouting.mockResolvedValue([failing, slow, backup]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "HTTP_500",
          errorMessage: "Internal server error",
        })
        .mockResolvedValueOnce({
          success: false,
          errorCode: "TIMEOUT",
          errorMessage: "Request to Resend timed out after 10 seconds",
        });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
      expect(result.failures).toHaveLength(2);
      expect(result.failures?.[0]?.errorCode).toBe("HTTP_500");
      expect(result.failures?.[1]?.errorCode).toBe("TIMEOUT");
      expect(result.error).toBe(
        "Send outcome unknown — resend (Routed Provider): HTTP_500 — Internal server error; resend (Routed Provider): TIMEOUT — Request to Resend timed out after 10 seconds. The provider result could not be confirmed, so remaining providers were not attempted to avoid a possible duplicate delivery.",
      );
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "pending_reconciliation" }),
      );
    });

    it("returns an unknown-outcome diagnostic when the only provider times out", async () => {
      mockedResolveRouting.mockResolvedValue([{ ...ROUTED_PROVIDER, id: "ep_first" }]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "TIMEOUT",
        errorMessage: "Request to Resend timed out after 10 seconds",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(result.error).toContain("Send outcome unknown");
      expect(result.error).toContain("TIMEOUT");
      expect(result.error).toContain("avoid a possible duplicate delivery");
    });
  });

  describe("suppression handling", () => {
    it("fails the message when every recipient is suppressed", async () => {
      mockMessageDb([
        { ...MESSAGE, toAddresses: JSON.stringify(["bad@example.com", "worse@example.com"]) },
      ]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(["bad@example.com", "worse@example.com"]),
        status: "sending",
      });
      mockedCheckSuppressions.mockResolvedValue([
        { emailAddress: "bad@example.com", reason: "bounced" },
        { emailAddress: "worse@example.com", reason: "bounced" },
      ]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("failed");
      expect(result.error).toContain("Suppressed addresses: bad@example.com");
      expect(result.skippedRecipients).toEqual(["bad@example.com", "worse@example.com"]);
      expect(mockedResolveRouting).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "failed" }),
      );
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          emailProviderId: null,
          status: "failed",
          errorCode: "SUPPRESSED",
          errorMessage: "Suppressed recipients: bad@example.com, worse@example.com",
        }),
      );
    });

    it("delivers to the remaining recipients when one recipient is suppressed", async () => {
      mockMessageDb([
        {
          ...MESSAGE,
          toAddresses: JSON.stringify(["good@example.com", " bad@example.com "]),
        },
      ]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(["good@example.com", " bad@example.com "]),
        status: "sending",
      });
      mockedCheckSuppressions.mockResolvedValue([
        { emailAddress: "bad@example.com", reason: "bounced" },
      ]);
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.skippedRecipients).toEqual(["bad@example.com"]);
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(FAKE_ADAPTER.send).toHaveBeenCalledWith(
        expect.objectContaining({ to: ["good@example.com"] }),
        expect.anything(),
      );
    });

    it("books the delivered recipients only", async () => {
      mockMessageDb([
        {
          ...MESSAGE,
          toAddresses: JSON.stringify(["good@example.com", "bad@example.com"]),
        },
      ]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(["good@example.com", "bad@example.com"]),
        status: "sending",
      });
      mockedCheckSuppressions.mockResolvedValue([
        { emailAddress: "bad@example.com", reason: "bounced" },
      ]);
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      await processMessage("msg_001");

      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("stores the skipped recipients so an idempotent replay reports them", async () => {
      mockMessageDb([
        {
          ...MESSAGE,
          toAddresses: JSON.stringify(["good@example.com", "bad@example.com"]),
        },
      ]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(["good@example.com", "bad@example.com"]),
        status: "sending",
      });
      mockedCheckSuppressions.mockResolvedValue([
        { emailAddress: "bad@example.com", reason: "bounced" },
      ]);
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      await processMessage("msg_001");

      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({
          metadata: expect.stringContaining("bad@example.com"),
        }),
      );
    });

    function metadataUpdates(): Record<string, unknown>[] {
      return mockedUpdateEmailMessage.mock.calls
        .map((call) => call[1] as Record<string, unknown> | undefined)
        .filter(
          (update): update is Record<string, unknown> =>
            update !== undefined && "metadata" in update,
        );
    }

    it("matches suppressed recipients regardless of case and surrounding whitespace", async () => {
      const recipients = [" blocked@example.com ", "Mixed@Example.COM"];
      mockMessageDb([{ ...MESSAGE, toAddresses: JSON.stringify(recipients) }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: JSON.stringify(recipients),
        status: "sending",
      });
      mockedCheckSuppressions.mockResolvedValue([
        { emailAddress: "BLOCKED@EXAMPLE.COM", reason: "bounced" },
        { emailAddress: " mixed@example.com ", reason: "complained" },
      ]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("failed");
      expect(result.skippedRecipients).toEqual(["blocked@example.com", "Mixed@Example.COM"]);
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      const stored = metadataUpdates();
      expect(stored).toHaveLength(1);
      const parsed = JSON.parse(stored[0]!.metadata as string) as {
        __esiray_delivery?: { skipped_recipients?: string[]; recipient_count?: number };
      };
      expect(parsed.__esiray_delivery?.skipped_recipients).toEqual([
        "blocked@example.com",
        "Mixed@Example.COM",
      ]);
      expect(parsed.__esiray_delivery?.recipient_count).toBe(0);
    });

    it("does not store skipped-recipient metadata when nobody was suppressed", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.skippedRecipients).toBeUndefined();
      expect(metadataUpdates()).toHaveLength(0);
    });

    it("treats a message with no recipients as deliverable rather than all-suppressed", async () => {
      mockMessageDb([{ ...MESSAGE, toAddresses: "[]" }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: "[]",
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.skippedRecipients).toBeUndefined();
      expect(FAKE_ADAPTER.send).toHaveBeenCalledWith(
        expect.objectContaining({ to: [] }),
        expect.anything(),
      );
    });

    it("treats malformed recipient JSON as zero recipients", async () => {
      mockMessageDb([{ ...MESSAGE, toAddresses: "not-json" }]);
      mockedClaimMessage.mockResolvedValue({
        ...MESSAGE,
        toAddresses: "not-json",
        status: "sending",
      });
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledWith(
        expect.objectContaining({ to: [] }),
        expect.anything(),
      );
    });
  });

  describe("orchestration failover paths", () => {
    it("treats a routing failure as no available providers", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mockedResolveRouting.mockRejectedValue(new Error("rules exploded"));

        const result = await processMessage("msg_001");

        expect(result.status).toBe("all_providers_failed");
        expect(result.error).toBe(
          "No email providers available — add or enable a provider, or wait for open circuits to close",
        );
        expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
          "msg_001",
          expect.objectContaining({
            status: "all_providers_failed",
            completedAt: expect.any(String),
          }),
        );
        const logs = errorSpy.mock.calls.map(
          (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
        );
        expect(logs).toContainEqual(
          expect.objectContaining({
            level: "error",
            event: "send-engine.routing_failed",
            messageId: "msg_001",
          }),
        );
        expect(mockedIncrementUsage).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });

    it("records ADAPTER_MISSING when no adapter exists for the slug", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      let fakeNow = 4_000_000;
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      try {
        mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
        mockedGetAdapter.mockImplementation(() => {
          fakeNow += 750;
          return null;
        });

        const result = await processMessage("msg_001");

        expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
        expect(result.status).toBe("all_providers_failed");
        expect(result.latencyMs).toBe(750);
        expect(result.error).toContain("ADAPTER_MISSING");
        expect(result.error).toContain('No adapter registered for provider "resend"');
        expect(result.failures?.[0]).toEqual({
          providerId: "ep_routed",
          providerName: "Routed Provider",
          providerSlug: "resend",
          errorCode: "ADAPTER_MISSING",
          errorMessage: 'No adapter registered for provider "resend"',
        });
        expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
          expect.objectContaining({
            attemptNumber: 1,
            status: "failed",
            errorCode: "ADAPTER_MISSING",
            errorMessage: "No adapter for provider: resend",
            latencyMs: 750,
            costMicros: "0",
          }),
        );
        expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
          "msg_001",
          expect.objectContaining({
            status: "all_providers_failed",
            finalProviderId: null,
            attemptCount: 1,
            totalCostMicros: "0",
          }),
        );
        const logs = errorSpy.mock.calls.map(
          (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
        );
        expect(logs).toContainEqual(
          expect.objectContaining({
            level: "error",
            event: "send-engine.adapter_missing",
            providerId: "ep_routed",
            providerSlug: "resend",
            error: expect.objectContaining({ message: "No adapter registered" }),
          }),
        );
        expect(mockedUpdateProviderHealth).not.toHaveBeenCalled();
      } finally {
        nowSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });

    it("skips holes in the provider list without failing the send", async () => {
      mockedResolveRouting.mockResolvedValue([
        undefined as unknown as EmailProviderWithHealth,
        ROUTED_PROVIDER,
      ]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.providerId).toBe("ep_routed");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(mockedCreateSendAttempt).toHaveBeenCalledTimes(1);
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          emailProviderId: "ep_routed",
          attemptNumber: 2,
          status: "success",
        }),
      );
    });

    it("skips an open circuit and delivers through the next provider", async () => {
      mockedResolveRouting.mockResolvedValue([FORCED_PROVIDER, ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.providerId).toBe("ep_routed");
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(result.failures).toHaveLength(1);
      expect(result.failures?.[0]?.errorCode).toBe("CIRCUIT_OPEN");
      expect(result.error).toBeUndefined();
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({
          status: "delivered",
          attemptCount: 1,
          finalProviderId: "ep_routed",
          completedAt: expect.any(String),
        }),
      );
      expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
    });

    it("normalizes non-Error credential decryption rejections", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      mockedDecryptCredentials.mockRejectedValue("ciphertext corrupt" as never);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.failures?.[0]).toMatchObject({
        errorCode: "CREDENTIALS_ERROR",
        errorMessage: "Credential decryption failed",
      });
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptNumber: 1,
          status: "failed",
          errorCode: "CREDENTIALS_ERROR",
          errorMessage: "Credential decryption failed",
          costMicros: "0",
        }),
      );
    });

    it.each(["CREDENTIALS_ERROR", "CREDENTIALS_MISSING", "ADAPTER_MISSING"])(
      "fails over without punishing the breaker for provider config error %s",
      async (errorCode) => {
        const misconfigured = { ...ROUTED_PROVIDER, id: "ep_mis" };
        const backup = { ...ROUTED_PROVIDER, id: "ep_backup" };
        mockedResolveRouting.mockResolvedValue([misconfigured, backup]);
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockResolvedValueOnce({
            success: false,
            errorCode,
            errorMessage: "provider configuration problem",
          })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(result.providerId).toBe("ep_backup");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
        expect(mockedUpdateProviderHealth).toHaveBeenCalledTimes(1);
        expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
          "ep_backup",
          expect.objectContaining({ status: "healthy" }),
        );
      },
    );

    it("skips remaining providers after the overall send deadline is exceeded", async () => {
      const slowFirst = { ...ROUTED_PROVIDER, id: "ep_slow" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([slowFirst, second]);
      let fakeNow = Date.now();
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      try {
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockImplementationOnce(async () => {
            fakeNow += 30_000;
            return { success: false, errorCode: "HTTP_500", errorMessage: "slow failure" };
          })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("all_providers_failed");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
        expect(result.failures?.map((failure) => failure.errorCode)).toEqual([
          "HTTP_500",
          "SEND_DEADLINE_EXCEEDED",
        ]);
        expect(result.failures?.[1]).toEqual({
          providerId: "ep_second",
          providerName: "Routed Provider",
          providerSlug: "resend",
          errorCode: "SEND_DEADLINE_EXCEEDED",
          errorMessage: "Overall send deadline exceeded — remaining providers skipped",
        });
        expect(result.error).toContain("SEND_DEADLINE_EXCEEDED");
        expect(mockedIncrementUsage).not.toHaveBeenCalled();
      } finally {
        nowSpy.mockRestore();
      }
    });

    it("attempts the first provider even when the clock reads past the deadline", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      const base = 2_000_000;
      let calls = 0;
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => {
        calls += 1;
        return calls === 1 ? base : base + 30_000;
      });
      try {
        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it("attempts the next provider when the deadline is reached exactly", async () => {
      const first = { ...ROUTED_PROVIDER, id: "ep_first" };
      const second = { ...ROUTED_PROVIDER, id: "ep_second" };
      mockedResolveRouting.mockResolvedValue([first, second]);
      const base = 3_000_000;
      let fakeNow = base;
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      try {
        (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
          .mockImplementationOnce(async () => {
            fakeNow = base + 25_000;
            return { success: false, errorCode: "HTTP_500", errorMessage: "slow failure" };
          })
          .mockResolvedValueOnce(SUCCESS_RESULT);

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(2);
        expect(result.providerId).toBe("ep_second");
      } finally {
        nowSpy.mockRestore();
      }
    });

    it("reports a non-Error adapter exception with a safe fallback message", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockRejectedValue("socket hangup");

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.failures?.[0]).toMatchObject({
        errorCode: "ADAPTER_ERROR",
        errorMessage: "Unknown error",
      });
      expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "failed",
          errorCode: "ADAPTER_ERROR",
          errorMessage: "Unknown error",
        }),
      );
    });

    it("fills in fallback error code and message when the adapter omits them", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.failures?.[0]).toMatchObject({
        errorCode: "UNKNOWN_ERROR",
        errorMessage: "Provider rejected the message",
      });
      expect(mockedUpdateProviderHealth).toHaveBeenCalledWith(
        "ep_routed",
        expect.objectContaining({ consecutiveFailures: 1 }),
      );
    });

    it("reports no diagnostics when routing resolves only holes", async () => {
      mockedResolveRouting.mockResolvedValue([undefined as unknown as EmailProviderWithHealth]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.error).toBeUndefined();
      expect(result.failures).toBeUndefined();
      expect(result.errorCode).toBeUndefined();
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
    });
  });

  describe("per-connection send limits", () => {
    it("reserves quota when only a monthly limit is configured", async () => {
      const monthly = { ...ROUTED_PROVIDER, id: "ep_monthly", monthlyLimit: 10 };
      const monthWindow = { ...DAY_WINDOW, key: "month-window", window: "month" as const };
      mockedResolveRouting.mockResolvedValue([monthly]);
      mockedBuildQuotaWindows.mockReturnValue({
        day: null,
        month: monthWindow as unknown as ReturnType<typeof buildProviderQuotaWindows>["month"],
      });
      mockedReserveQuota.mockResolvedValue({ allowed: true, windows: [] });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(mockedReserveQuota).toHaveBeenCalledTimes(1);
      expect(mockedReserveQuota).toHaveBeenCalledWith(expect.anything(), {
        day: null,
        month: monthWindow,
      });
    });

    it("does not reserve quota for connections without limits", async () => {
      mockedResolveRouting.mockResolvedValue([ROUTED_PROVIDER]);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(mockedReserveQuota).not.toHaveBeenCalled();
      expect(mockedReleaseQuota).not.toHaveBeenCalled();
    });

    it("skips a connection at its limit and delivers through the next provider", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        mockedResolveRouting.mockResolvedValue([LIMITED_PROVIDER, SECOND_PROVIDER]);
        mockedBuildQuotaWindows.mockImplementation(limitedWindows);
        mockedReserveQuota
          .mockResolvedValueOnce(DENIAL)
          .mockResolvedValueOnce({ allowed: true, windows: [DAY_WINDOW] });

        const result = await processMessage("msg_001");

        expect(result.status).toBe("delivered");
        expect(result.providerId).toBe("ep_second");
        expect(result.errorCode).toBeUndefined();
        expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
        expect(mockedCreateSendAttempt).toHaveBeenCalledTimes(1);
        expect(mockedCreateSendAttempt).toHaveBeenCalledWith(
          expect.objectContaining({ emailProviderId: "ep_second", status: "success" }),
        );
        expect(result.failures).toHaveLength(1);
        expect(result.failures?.[0]).toMatchObject({
          providerId: "ep_limited",
          errorCode: "PROVIDER_LIMIT_REACHED",
        });
        expect(result.failures?.[0]?.errorMessage).toContain(
          "Daily send limit of 3 emails reached",
        );
        expect(mockedReleaseQuota).not.toHaveBeenCalled();
        const logs = warnSpy.mock.calls.map(
          (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
        );
        expect(logs).toContainEqual(
          expect.objectContaining({
            level: "warn",
            event: "send-engine.provider_limit_reached",
            providerId: "ep_limited",
          }),
        );
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("fails with a distinct limit code when every connection is at its limit", async () => {
      mockedResolveRouting.mockResolvedValue([LIMITED_PROVIDER]);
      mockedBuildQuotaWindows.mockImplementation(limitedWindows);
      mockedReserveQuota.mockResolvedValue(DENIAL);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.errorCode).toBe("PROVIDER_LIMIT_REACHED");
      expect(result.error).toContain("Daily send limit of 3 emails reached");
      expect(result.failures?.[0]?.errorCode).toBe("PROVIDER_LIMIT_REACHED");
      expect(FAKE_ADAPTER.send).not.toHaveBeenCalled();
      expect(mockedCreateSendAttempt).not.toHaveBeenCalled();
      expect(mockedUpdateEmailMessage).toHaveBeenCalledWith(
        "msg_001",
        expect.objectContaining({ status: "all_providers_failed", attemptCount: 0 }),
      );
    });

    it("returns the reserved unit when the attempt definitively fails", async () => {
      mockedResolveRouting.mockResolvedValue([LIMITED_PROVIDER, SECOND_PROVIDER]);
      mockedBuildQuotaWindows.mockImplementation(limitedWindows);
      mockedReserveQuota.mockResolvedValue({ allowed: true, windows: [DAY_WINDOW] });
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          success: false,
          errorCode: "HTTP_500",
          errorMessage: "Internal Server Error",
        })
        .mockResolvedValueOnce(SUCCESS_RESULT);

      const result = await processMessage("msg_001");

      expect(result.status).toBe("delivered");
      expect(result.providerId).toBe("ep_second");
      expect(mockedReserveQuota).toHaveBeenCalledTimes(2);
      expect(mockedReleaseQuota).toHaveBeenCalledTimes(1);
      expect(mockedReleaseQuota).toHaveBeenCalledWith(expect.anything(), [DAY_WINDOW]);
    });

    it("keeps the reserved unit when the outcome is ambiguous", async () => {
      mockedResolveRouting.mockResolvedValue([LIMITED_PROVIDER, SECOND_PROVIDER]);
      mockedBuildQuotaWindows.mockImplementation(limitedWindows);
      mockedReserveQuota.mockResolvedValue({ allowed: true, windows: [DAY_WINDOW] });
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "TIMEOUT",
        errorMessage: "Request timed out after 10s",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("pending_reconciliation");
      expect(mockedReleaseQuota).not.toHaveBeenCalled();
      expect(FAKE_ADAPTER.send).toHaveBeenCalledTimes(1);
      expect(result.errorCode).toBeUndefined();
    });

    it("does not report the limit code when a real failure is also present", async () => {
      mockedResolveRouting.mockResolvedValue([LIMITED_PROVIDER, SECOND_PROVIDER]);
      mockedBuildQuotaWindows.mockImplementation(limitedWindows);
      mockedReserveQuota
        .mockResolvedValueOnce(DENIAL)
        .mockResolvedValueOnce({ allowed: true, windows: [DAY_WINDOW] });
      (FAKE_ADAPTER.send as ReturnType<typeof vi.fn>).mockResolvedValue({
        success: false,
        errorCode: "HTTP_500",
        errorMessage: "Internal Server Error",
      });

      const result = await processMessage("msg_001");

      expect(result.status).toBe("all_providers_failed");
      expect(result.errorCode).toBeUndefined();
      expect(result.failures?.map((failure) => failure.errorCode)).toEqual([
        "PROVIDER_LIMIT_REACHED",
        "HTTP_500",
      ]);
    });
  });
});
