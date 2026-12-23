import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
vi.mock("@/lib/crypto", () => ({ randomHex: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { encryptEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { randomHex } from "@/lib/crypto";
import { rotateWebhookEndpointSecret } from "@/actions/webhook-endpoints/rotate";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedEncrypt = vi.mocked(encryptEndpointSecret);
const mockedRandomHex = vi.mocked(randomHex);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const EXISTING = {
  id: "wh_001",
  organizationId: "org_001",
  url: "https://hooks.example.com/esiray",
  secret: "enc_current",
  previousSecret: null,
  previousSecretExpiresAt: null,
  subscribedEvents: "[]",
  isActive: true,
  createdAt: "2026-11-05T10:00:00.000Z",
};

function mockRotateDb(options: {
  selectRows?: Record<string, unknown>[];
  updateRows?: Record<string, unknown>[];
}) {
  const limit = vi.fn().mockResolvedValue(options.selectRows ?? []);
  const returning = vi.fn().mockResolvedValue(options.updateRows ?? []);
  const where = vi.fn(() => ({ returning }));
  const set = vi.fn(() => ({ where }));
  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({
      from: vi.fn(() => ({ where: vi.fn(() => ({ limit })) })),
    })),
    update: vi.fn(() => ({ set })),
  } as unknown as ReturnType<typeof getDb>);
  return { set, limit };
}

describe("rotateWebhookEndpointSecret", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedEncrypt.mockResolvedValue("enc_new");
    mockedRandomHex.mockReturnValue("new_secret_once");
    mockRotateDb({
      selectRows: [EXISTING],
      updateRows: [
        {
          ...EXISTING,
          secret: "enc_new",
          previousSecret: "enc_current",
          previousSecretExpiresAt: "2099-01-01T00:00:00.000Z",
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retires the current secret for a 24-hour grace window and returns the new secret once", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-05T12:00:00.000Z"));
    const { set } = mockRotateDb({
      selectRows: [EXISTING],
      updateRows: [{ ...EXISTING, secret: "enc_new" }],
    });

    const result = await rotateWebhookEndpointSecret({
      id: "wh_001",
      organizationId: "org_001",
    });

    expect(mockedEncrypt).toHaveBeenCalledWith("new_secret_once");
    expect(set).toHaveBeenCalledWith({
      secret: "enc_new",
      previousSecret: "enc_current",
      previousSecretExpiresAt: "2026-11-06T12:00:00.000Z",
    });
    expect(result).toEqual({
      id: "wh_001",
      secret: "new_secret_once",
      previousSecretExpiresAt: "2026-11-06T12:00:00.000Z",
    });
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "webhook_endpoint.secret_rotated",
      targetType: "webhook_endpoint",
      targetId: "wh_001",
      metadata: { previousSecretExpiresAt: "2026-11-06T12:00:00.000Z" },
    });
  });

  it("rejects plain members without reading or writing", async () => {
    const { limit, set } = mockRotateDb({ selectRows: [EXISTING] });
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      rotateWebhookEndpointSecret({ id: "wh_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(limit).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("returns 404 for an endpoint outside the organization", async () => {
    const { set } = mockRotateDb({ selectRows: [] });

    await expect(
      rotateWebhookEndpointSecret({ id: "wh_other", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(set).not.toHaveBeenCalled();
    expect(mockedRandomHex).not.toHaveBeenCalled();
  });

  it("requires an id", async () => {
    await expect(
      rotateWebhookEndpointSecret({ id: "", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("wraps encryption failures in a 500 without updating", async () => {
    const { set } = mockRotateDb({ selectRows: [EXISTING] });
    mockedEncrypt.mockRejectedValue(new Error("bad key"));

    await expect(
      rotateWebhookEndpointSecret({ id: "wh_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt signing secret"),
    });
    expect(set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
