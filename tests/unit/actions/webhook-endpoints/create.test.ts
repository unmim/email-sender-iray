import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/webhooks/endpoint-secrets", () => ({
  encryptEndpointSecret: vi.fn(),
  readEndpointSecret: vi.fn(),
}));
vi.mock("@/lib/webhooks/validate-endpoint-url", () => ({
  validateEndpointUrl: vi.fn(),
  validateEndpointUrlWithDns: vi.fn(),
}));
vi.mock("@/lib/crypto", () => ({ randomHex: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { encryptEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { validateEndpointUrlWithDns } from "@/lib/webhooks/validate-endpoint-url";
import { randomHex } from "@/lib/crypto";
import { createWebhookEndpoint } from "@/actions/webhook-endpoints/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedEncrypt = vi.mocked(encryptEndpointSecret);
const mockedValidate = vi.mocked(validateEndpointUrlWithDns);
const mockedRandomHex = vi.mocked(randomHex);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const ROW = {
  id: "wh_001",
  organizationId: "org_001",
  url: "https://hooks.example.com/esiray",
  secret: "enc_secret",
  previousSecret: null,
  previousSecretExpiresAt: null,
  subscribedEvents: "[]",
  isActive: true,
  createdAt: "2026-11-05T10:00:00.000Z",
};

function mockInsertDb(rows: Record<string, unknown>[] = [ROW]) {
  const values = vi.fn(() => ({ returning: vi.fn().mockResolvedValue(rows) }));
  const insert = vi.fn(() => ({ values }));
  mockedGetDb.mockReturnValue({ insert } as unknown as ReturnType<typeof getDb>);
  return { insert, values };
}

describe("createWebhookEndpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedEncrypt.mockResolvedValue("enc_secret");
    mockedValidate.mockResolvedValue({ ok: true });
    mockedRandomHex.mockReturnValue("plain_secret_once");
    mockInsertDb();
  });

  it("validates the URL with DNS, encrypts a new secret, and returns it once", async () => {
    const { values } = mockInsertDb();

    const result = await createWebhookEndpoint({
      organizationId: "org_001",
      url: "  https://hooks.example.com/esiray  ",
    });

    expect(mockedValidate).toHaveBeenCalledWith(
      "https://hooks.example.com/esiray",
      expect.objectContaining({ allowLocalhost: false }),
    );
    expect(mockedEncrypt).toHaveBeenCalledWith("plain_secret_once");
    expect(values).toHaveBeenCalledWith({
      organizationId: "org_001",
      url: "https://hooks.example.com/esiray",
      secret: "enc_secret",
      subscribedEvents: "[]",
    });
    expect(result.secret).toBe("plain_secret_once");
    expect(result.subscribedEvents).toEqual([]);
    expect(result.hasPreviousSecret).toBe(false);
    expect(result).not.toHaveProperty("previousSecret");
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "webhook_endpoint.created",
      targetType: "webhook_endpoint",
      targetId: "wh_001",
    });
  });

  it("rejects a hostname the DNS guard refuses before any write", async () => {
    const { insert } = mockInsertDb();
    mockedValidate.mockResolvedValue({
      ok: false,
      reason: "must not target a private or internal network address",
    });

    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "https://internal.example.com" }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "url must not target a private or internal network address",
    });
    expect(insert).not.toHaveBeenCalled();
    expect(mockedEncrypt).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("rejects missing input before validating or authorizing", async () => {
    await expect(
      createWebhookEndpoint({ organizationId: "", url: "https://hooks.example.com" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedValidate).not.toHaveBeenCalled();
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects unknown subscribed events", async () => {
    await expect(
      createWebhookEndpoint({
        organizationId: "org_001",
        url: "https://hooks.example.com",
        subscribedEvents: ["delivered", "not_a_real_event"],
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Unknown event types: not_a_real_event",
    });
  });

  it("rejects plain members without writing", async () => {
    const { insert } = mockInsertDb();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "https://hooks.example.com" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(insert).not.toHaveBeenCalled();
    expect(mockedEncrypt).not.toHaveBeenCalled();
  });

  it("wraps secret encryption failures in a 500", async () => {
    mockedEncrypt.mockRejectedValue(new Error("bad key material"));

    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "https://hooks.example.com" }),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt signing secret"),
    });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("returns 500 without auditing when the insert yields no row", async () => {
    mockInsertDb([]);

    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "https://hooks.example.com" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("propagates membership failures without writing or auditing", async () => {
    const { insert } = mockInsertDb();
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      createWebhookEndpoint({ organizationId: "org_001", url: "https://hooks.example.com" }),
    ).rejects.toThrow("no access");
    expect(insert).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
