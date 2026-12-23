import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/webhooks/validate-endpoint-url", () => ({
  validateEndpointUrl: vi.fn(),
  validateEndpointUrlWithDns: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { validateEndpointUrlWithDns } from "@/lib/webhooks/validate-endpoint-url";
import { updateWebhookEndpoint } from "@/actions/webhook-endpoints/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedValidate = vi.mocked(validateEndpointUrlWithDns);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const ROW = {
  id: "wh_001",
  organizationId: "org_001",
  url: "https://hooks.example.com/v2",
  secret: "enc_secret",
  previousSecret: "enc_previous",
  previousSecretExpiresAt: "2026-11-06T10:00:00.000Z",
  subscribedEvents: '["bounced"]',
  isActive: true,
  createdAt: "2026-11-05T10:00:00.000Z",
};

function mockUpdateDb(rows: Record<string, unknown>[] = [ROW]) {
  const returning = vi.fn().mockResolvedValue(rows);
  const where = vi.fn(() => ({ returning }));
  const set = vi.fn(() => ({ where }));
  mockedGetDb.mockReturnValue({
    update: vi.fn(() => ({ set })),
  } as unknown as ReturnType<typeof getDb>);
  return { set, where };
}

describe("updateWebhookEndpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedValidate.mockResolvedValue({ ok: true });
    mockUpdateDb();
  });

  it("validates the new URL and returns a redacted endpoint", async () => {
    const { set } = mockUpdateDb();

    const result = await updateWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
      data: { url: "https://hooks.example.com/v2" },
    });

    expect(mockedValidate).toHaveBeenCalledWith(
      "https://hooks.example.com/v2",
      expect.objectContaining({ allowLocalhost: false }),
    );
    expect(set).toHaveBeenCalledWith({ url: "https://hooks.example.com/v2" });
    expect(result).toMatchObject({
      id: "wh_001",
      url: "https://hooks.example.com/v2",
      secret: "",
      subscribedEvents: ["bounced"],
    });
    expect(result).not.toHaveProperty("previousSecret");
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "webhook_endpoint.updated",
      targetType: "webhook_endpoint",
      targetId: "wh_001",
      metadata: { fields: ["url"] },
    });
  });

  it("normalizes the subscribed event list", async () => {
    const { set } = mockUpdateDb();

    await updateWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
      data: { subscribedEvents: [" delivered ", "", "bounced"] },
    });

    expect(set).toHaveBeenCalledWith({ subscribedEvents: '["delivered","bounced"]' });
  });

  it("rejects a URL the DNS guard refuses", async () => {
    const { set } = mockUpdateDb();
    mockedValidate.mockResolvedValue({
      ok: false,
      reason: "must not target a private or internal network address",
    });

    await expect(
      updateWebhookEndpoint({
        id: "wh_001",
        organizationId: "org_001",
        data: { url: "https://internal.example.com" },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("rejects unknown event types", async () => {
    await expect(
      updateWebhookEndpoint({
        id: "wh_001",
        organizationId: "org_001",
        data: { subscribedEvents: ["not_a_real_event"] },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("rejects an empty update", async () => {
    await expect(
      updateWebhookEndpoint({ id: "wh_001", organizationId: "org_001", data: {} }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("rejects plain members before any write", async () => {
    const { set } = mockUpdateDb();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateWebhookEndpoint({
        id: "wh_001",
        organizationId: "org_001",
        data: { isActive: false },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(set).not.toHaveBeenCalled();
  });

  it("returns 404 when the scoped endpoint does not exist", async () => {
    mockUpdateDb([]);

    await expect(
      updateWebhookEndpoint({
        id: "wh_missing",
        organizationId: "org_001",
        data: { isActive: false },
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("toggles activation without touching the URL or events", async () => {
    const { set } = mockUpdateDb();

    await updateWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
      data: { isActive: false },
    });

    expect(set).toHaveBeenCalledWith({ isActive: false });
    expect(mockedValidate).not.toHaveBeenCalled();
  });

  it("allows admins to update an endpoint", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));

    await expect(
      updateWebhookEndpoint({
        id: "wh_001",
        organizationId: "org_001",
        data: { isActive: true },
      }),
    ).resolves.toMatchObject({ id: "wh_001" });
  });

  it("propagates membership failures without writing or auditing", async () => {
    const { set } = mockUpdateDb();
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      updateWebhookEndpoint({
        id: "wh_001",
        organizationId: "org_001",
        data: { isActive: false },
      }),
    ).rejects.toThrow("no access");
    expect(set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("audits every changed field name", async () => {
    mockUpdateDb();

    await updateWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
      data: { url: "https://hooks.example.com/v2", isActive: false },
    });

    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { fields: expect.arrayContaining(["url", "isActive"]) },
      }),
    );
  });
});
