import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { getAuthenticatedSession, verifyOrganizationMembership } from "@/lib/services/auth";
import { AuthorizationError } from "@/domain/errors";
import { getApiKey } from "@/actions/api-keys/get";
import { getEmailProvider } from "@/actions/email-providers/get";
import { getRoutingRule } from "@/actions/routing-rules/get";
import { getSuppression } from "@/actions/suppressions/get";
import { getSendingDomain } from "@/actions/sending-domains/get";
import { getEmailMessage } from "@/actions/email-messages/get";
import { updateEmailMessage } from "@/actions/email-messages/update";
import { getOrganizationInvite } from "@/actions/organization-invites/get";
import { getMember } from "@/actions/organization-members/get";
import { getPaddleEvent } from "@/actions/paddle-events/get";
import { getAuditLog } from "@/actions/audit-logs/get";
import { getWebhookEndpoint } from "@/actions/webhook-endpoints/get";
import { getOrganization } from "@/actions/organizations/get";
import { listProviderEvents } from "@/actions/provider-events/get";
import { createProviderEvent } from "@/actions/provider-events/create";
import { getProviderHealth } from "@/actions/provider-health/get";
import { updateProviderHealth } from "@/actions/provider-health/update";
import { getDomainProviderVerification } from "@/actions/domain-provider-verifications/get";
import { startDomainProviderVerification } from "@/actions/domain-provider-verifications/start";
import { checkDomainProviderVerification } from "@/actions/domain-provider-verifications/check";
import { setDomainProviderVerificationRecords } from "@/actions/domain-provider-verifications/set-records";
import { listSendAttempts } from "@/actions/send-attempts/get";
import { createSendAttempt } from "@/actions/send-attempts/create";

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function mockSelectSequence(rowsByCall: Record<string, unknown>[][]): void {
  let call = 0;
  const limit = vi.fn(() => {
    const rows = rowsByCall[call] ?? [];
    call += 1;
    return Promise.resolve(rows);
  });
  const returning = vi.fn().mockResolvedValue([]);
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit,
    offset: vi.fn().mockResolvedValue([]),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    returning,
    leftJoin: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

const ORG_ROW = { organizationId: "org_foreign" };

function rowWithOrg(id: string): Record<string, unknown> {
  return { id, ...ORG_ROW };
}

async function expectUniform404(action: () => Promise<unknown>): Promise<void> {
  await expect(action()).rejects.toMatchObject({
    statusCode: 404,
    code: "NOT_FOUND",
  });
}

describe("by-id actions return uniform 404s for foreign rows", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue({
      user: { id: "user_1" },
    } as never);
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());
  });

  it("getApiKey by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("key_001")]]);
    await expectUniform404(() => getApiKey({ id: "key_001" }));
  });

  it("getEmailProvider by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("ep_001")]]);
    await expectUniform404(() => getEmailProvider({ id: "ep_001" }));
  });

  it("getRoutingRule by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("rr_001")]]);
    await expectUniform404(() => getRoutingRule({ id: "rr_001" }));
  });

  it("getSuppression by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("sup_001")]]);
    await expectUniform404(() => getSuppression({ id: "sup_001" }));
  });

  it("getSendingDomain by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("sd_001")]]);
    await expectUniform404(() => getSendingDomain({ id: "sd_001" }));
  });

  it("getEmailMessage by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("msg_001")]]);
    await expectUniform404(() => getEmailMessage({ id: "msg_001" }));
  });

  it("updateEmailMessage by id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      updateEmailMessage({ id: "msg_001", data: { status: "delivered" } }),
    );
  });

  it("getOrganizationInvite by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("inv_001")]]);
    await expectUniform404(() => getOrganizationInvite({ id: "inv_001" }));
  });

  it("getMember by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("mem_001")]]);
    await expectUniform404(() => getMember({ id: "mem_001" }));
  });

  it("getPaddleEvent by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("pe_001")]]);
    await expectUniform404(() => getPaddleEvent({ id: "pe_001" }));
  });

  it("getAuditLog by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("al_001")]]);
    await expectUniform404(() => getAuditLog({ id: "al_001" }));
  });

  it("getWebhookEndpoint by id returns 404 instead of 403", async () => {
    mockSelectSequence([[rowWithOrg("wh_001")]]);
    await expectUniform404(() => getWebhookEndpoint({ id: "wh_001" }));
  });

  it("getOrganization by id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ id: "org_foreign" }]]);
    await expectUniform404(() => getOrganization({ id: "org_foreign" }));
  });

  it("listProviderEvents by message id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() => listProviderEvents({ emailMessageId: "msg_foreign" }));
  });

  it("createProviderEvent under a foreign message returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      createProviderEvent({
        emailMessageId: "msg_foreign",
        eventType: "delivered",
        occurredAt: "2026-09-29T10:00:00.000Z",
      }),
    );
  });

  it("getProviderHealth by provider id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ id: "ph_001", emailProviderId: "ep_foreign" }], [{ ...ORG_ROW }]]);
    await expectUniform404(() => getProviderHealth({ emailProviderId: "ep_foreign" }));
  });

  it("updateProviderHealth by provider id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      updateProviderHealth({ emailProviderId: "ep_foreign", status: "healthy" }),
    );
  });

  it("getDomainProviderVerification by id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ id: "dpv_001", sendingDomainId: "sd_foreign" }], [{ ...ORG_ROW }]]);
    await expectUniform404(() => getDomainProviderVerification({ id: "dpv_001" }));
  });

  it("getDomainProviderVerification by domain id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() => getDomainProviderVerification({ sendingDomainId: "sd_foreign" }));
  });

  it("startDomainProviderVerification under a foreign domain returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      startDomainProviderVerification({
        sendingDomainId: "sd_foreign",
        emailProviderId: "ep_foreign",
      }),
    );
  });

  it("checkDomainProviderVerification by id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ id: "dpv_001", sendingDomainId: "sd_foreign" }], [{ ...ORG_ROW }]]);
    await expectUniform404(() => checkDomainProviderVerification({ id: "dpv_001" }));
  });

  it("setDomainProviderVerificationRecords by id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ id: "dpv_001", sendingDomainId: "sd_foreign" }], [{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      setDomainProviderVerificationRecords({
        id: "dpv_001",
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    );
  });

  it("listSendAttempts by message id returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() => listSendAttempts({ emailMessageId: "msg_foreign" }));
  });

  it("createSendAttempt under a foreign message returns 404 instead of 403", async () => {
    mockSelectSequence([[{ ...ORG_ROW }]]);
    await expectUniform404(() =>
      createSendAttempt({
        emailMessageId: "msg_foreign",
        emailProviderId: "ep_foreign",
        attemptNumber: 1,
        status: "failed",
      }),
    );
  });
});
