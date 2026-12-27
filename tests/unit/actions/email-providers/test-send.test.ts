import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createEmailMessageInternal: vi.fn(),
  createSendAttemptInternal: vi.fn(),
  updateProviderHealthInternal: vi.fn(),
  updateEmailMessageInternal: vi.fn(),
  incrementUsageInternal: vi.fn(),
  createProviderEventInternal: vi.fn(),
  createSuppressionInternal: vi.fn(),
  checkSuppressions: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { createEmailMessageInternal } from "@/lib/services/db";
import { processMessage } from "@/lib/send-engine";
import { sendProviderTestEmail } from "@/actions/email-providers/test-send";
import type { EmailMessage } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedCreateMessage = vi.mocked(createEmailMessageInternal);
const mockedProcessMessage = vi.mocked(processMessage);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const PROVIDER_ROW = {
  id: "ep_001",
  organizationId: "org_001",
};

const TEST_MESSAGE = {
  id: "msg_test_001",
  organizationId: "org_001",
  isTest: true,
} as unknown as EmailMessage;

function mockProviderLookup(rows: Record<string, unknown>[]): void {
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

describe("sendProviderTestEmail", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockProviderLookup([PROVIDER_ROW]);
    mockedCreateMessage.mockResolvedValue(TEST_MESSAGE);
    mockedProcessMessage.mockResolvedValue({
      status: "delivered",
      providerId: "ep_001",
      providerSlug: "resend",
      providerMessageId: "provider_msg_123",
      costMicros: "400",
      latencyMs: 200,
    });
  });

  it("creates a test message and forces the target provider", async () => {
    const result = await sendProviderTestEmail({
      organizationId: "org_001",
      emailProviderId: "ep_001",
      fromAddress: "sender@esiray.test",
      toAddress: "recipient@example.com",
    });

    expect(mockedCreateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        fromAddress: "sender@esiray.test",
        toAddresses: ["recipient@example.com"],
        tag: "test",
        isTest: true,
      }),
    );
    expect(mockedProcessMessage).toHaveBeenCalledWith("msg_test_001", {
      forceProviderId: "ep_001",
    });
    expect(result.messageId).toBe("msg_test_001");
    expect(result.status).toBe("delivered");
    expect(result.providerMessageId).toBe("provider_msg_123");
    expect(result.latencyMs).toBe(200);
  });

  it("rejects an invalid from address with 400", async () => {
    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "ep_001",
        fromAddress: "not-an-email",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects an invalid to address with 400", async () => {
    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "ep_001",
        fromAddress: "sender@esiray.test",
        toAddress: "nope",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects non-admin members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "ep_001",
        fromAddress: "sender@esiray.test",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("returns 404 when the provider belongs to another org", async () => {
    mockProviderLookup([{ id: "ep_001", organizationId: "org_other" }]);

    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "ep_001",
        fromAddress: "sender@esiray.test",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns 404 when the provider does not exist", async () => {
    mockProviderLookup([]);

    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "ep_ghost",
        fromAddress: "sender@esiray.test",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("passes engine failure diagnostics through to the dashboard result", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      error:
        "All providers failed — resend (Resend Prod): application_error — HTTP 401: Unauthenticated",
    });

    const result = await sendProviderTestEmail({
      organizationId: "org_001",
      emailProviderId: "ep_001",
      fromAddress: "sender@esiray.test",
      toAddress: "recipient@example.com",
    });

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toContain("HTTP 401: Unauthenticated");
  });

  it("requires organizationId and emailProviderId", async () => {
    await expect(
      sendProviderTestEmail({
        organizationId: "",
        emailProviderId: "ep_001",
        fromAddress: "sender@esiray.test",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      sendProviderTestEmail({
        organizationId: "org_001",
        emailProviderId: "",
        fromAddress: "sender@esiray.test",
        toAddress: "recipient@example.com",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
