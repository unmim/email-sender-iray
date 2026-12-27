import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/provider-credentials", () => ({
  encryptCredentials: vi.fn(),
  decryptCredentials: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { encryptCredentials } from "@/lib/provider-credentials";
import { recordAudit } from "@/actions/_lib/audit";
import { updateEmailProvider } from "@/actions/email-providers/update";
import { fakeResendApiKey, fakeWebhookSecret } from "../../../helpers/fake-keys";

const API_KEY = fakeResendApiKey("updated");
const WEBHOOK_SECRET = fakeWebhookSecret("updated");

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedEncrypt = vi.mocked(encryptCredentials);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const UPDATED_ROW = {
  id: "ep_001",
  organizationId: "org_001",
  providerId: "resend",
  displayName: "Resend Renamed",
  encryptedCredentials: "enc_old",
  encryptedWebhookSecret: null,
  encryptionKeyVersion: 1,
  isEnabled: 1,
  priority: 100,
  costPerEmailMicros: "0",
  costOverrideMicros: null,
  dailyLimit: null,
  monthlyLimit: null,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-21T04:00:00.000Z",
};

function mockUpdateDb(
  rows: Record<string, unknown>[],
  existing: { dailyLimit: number | null; monthlyLimit: number | null } | null = {
    dailyLimit: null,
    monthlyLimit: null,
  },
): {
  update: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
} {
  const update = vi.fn();
  const set = vi.fn();
  const returning = vi.fn().mockResolvedValue(rows);
  update.mockReturnValue({
    set: set.mockReturnValue({ where: vi.fn().mockReturnValue({ returning }) }),
  });
  const limit = vi.fn().mockResolvedValue(existing === null ? [] : [existing]);
  const select = vi.fn().mockReturnValue({
    from: vi.fn().mockReturnValue({ where: vi.fn().mockReturnValue({ limit }) }),
  });
  mockedGetDb.mockReturnValue({ update, select } as unknown as ReturnType<typeof getDb>);
  return { update, set, select, limit };
}

describe("updateEmailProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedEncrypt.mockResolvedValue("enc_new");
    mockUpdateDb([UPDATED_ROW]);
  });

  it("updates allowed fields and returns the public view without ciphertext", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    const result = await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: {
        displayName: "Resend Renamed",
        isEnabled: false,
        priority: 10,
        costOverrideMicros: "120",
        dailyLimit: 50,
        monthlyLimit: 500,
      },
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedEncrypt).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        displayName: "Resend Renamed",
        isEnabled: false,
        priority: 10,
        costOverrideMicros: "120",
        dailyLimit: 50,
        monthlyLimit: 500,
        updatedAt: expect.any(String),
      }),
    );
    expect(result).toEqual({
      id: "ep_001",
      organizationId: "org_001",
      providerId: "resend",
      displayName: "Resend Renamed",
      isEnabled: 1,
      priority: 100,
      costOverrideMicros: null,
      dailyLimit: null,
      monthlyLimit: null,
      createdAt: "2026-09-20T04:00:00.000Z",
      updatedAt: "2026-09-21T04:00:00.000Z",
    });
    expect(result).not.toHaveProperty("encryptedCredentials");
    expect(result).not.toHaveProperty("encryptedWebhookSecret");
    expect(result).not.toHaveProperty("encryptionKeyVersion");
  });

  it("clears the cost override when null is provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { costOverrideMicros: null },
    });

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ costOverrideMicros: null }));
  });

  it("treats a zero cost override as the catalog list price", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { costOverrideMicros: "0" },
    });

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ costOverrideMicros: null }));
  });

  it("rejects a malformed cost override with 400 and writes nothing", async () => {
    const { update } = mockUpdateDb([UPDATED_ROW]);

    await expect(
      updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { costOverrideMicros: "-700" },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(update).not.toHaveBeenCalled();
  });

  it("leaves the stored cost override untouched when the field is omitted", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { displayName: "Resend Renamed" },
    });

    const setArg = set.mock.calls[0]?.[0] as Record<string, unknown>;
    expect("costOverrideMicros" in setArg).toBe(false);
  });

  it("encrypts credentials when credentials are provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { credentials: { api_key: API_KEY } },
    });

    expect(mockedEncrypt).toHaveBeenCalledWith({ api_key: API_KEY });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ encryptedCredentials: "enc_new" }));
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      updateEmailProvider({
        id: "",
        organizationId: "org_001",
        data: { displayName: "X" },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { displayName: "Resend Renamed" },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mockedEncrypt).not.toHaveBeenCalled();
  });

  it("throws 400 when no updatable fields are present", async () => {
    const { update } = mockUpdateDb([]);

    await expect(
      updateEmailProvider({ id: "ep_001", organizationId: "org_001", data: {} }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(update).not.toHaveBeenCalled();
  });

  it("wraps credential encryption failures in a 500 ActionError", async () => {
    mockedEncrypt.mockRejectedValue(new Error("kms down"));

    await expect(
      updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { credentials: { api_key: API_KEY } },
      }),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt credentials"),
    });
  });

  it("encrypts the webhook secret when provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { webhookSecret: WEBHOOK_SECRET },
    });

    expect(mockedEncrypt).toHaveBeenCalledWith({
      secret: WEBHOOK_SECRET,
    });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedWebhookSecret: "enc_new" }),
    );
  });

  it("clears the webhook secret when null is provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { webhookSecret: null },
    });

    expect(mockedEncrypt).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ encryptedWebhookSecret: null }));
  });

  it("clears the webhook secret when an empty string is provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { webhookSecret: "" },
    });

    expect(mockedEncrypt).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ encryptedWebhookSecret: null }));
  });

  it("leaves the stored webhook secret untouched when webhookSecret is omitted", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { displayName: "Resend Renamed" },
    });

    expect(mockedEncrypt).not.toHaveBeenCalled();
    const setArg = set.mock.calls[0]?.[0] as Record<string, unknown>;
    expect("encryptedWebhookSecret" in setArg).toBe(false);
  });

  it("updates encryptionKeyVersion when provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { encryptionKeyVersion: 2 },
    });

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ encryptionKeyVersion: 2 }));
  });

  it("wraps webhook secret encryption failures in a 500 ActionError", async () => {
    mockedEncrypt.mockRejectedValue(new Error("kms down"));

    await expect(
      updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { webhookSecret: WEBHOOK_SECRET },
      }),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt webhook secret"),
    });
  });

  it("throws 404 when the provider row no longer exists", async () => {
    mockUpdateDb([]);

    await expect(
      updateEmailProvider({
        id: "ep_ghost",
        organizationId: "org_001",
        data: { displayName: "Resend Renamed" },
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a provider.updated audit log with the changed field names only", async () => {
    mockUpdateDb([UPDATED_ROW]);

    await updateEmailProvider({
      id: "ep_001",
      organizationId: "org_001",
      data: { displayName: "Resend Renamed", isEnabled: false },
    });

    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "provider.updated",
      targetType: "email_provider",
      targetId: "ep_001",
      metadata: { fields: ["displayName", "isEnabled"] },
    });
  });

  it("does not record an audit log when the update fails with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { displayName: "Resend Renamed" },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  describe("send limits", () => {
    it("validates a single-sided limit against the stored counterpart", async () => {
      const { set } = mockUpdateDb([UPDATED_ROW], { dailyLimit: 100, monthlyLimit: 300 });

      await expect(
        updateEmailProvider({
          id: "ep_001",
          organizationId: "org_001",
          data: { monthlyLimit: 50 },
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "dailyLimit cannot exceed monthlyLimit",
      });
      expect(set).not.toHaveBeenCalled();
    });

    it("clears a limit when null is provided", async () => {
      const { set } = mockUpdateDb([UPDATED_ROW], { dailyLimit: 100, monthlyLimit: 300 });

      await updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { dailyLimit: null },
      });

      const setArg = set.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(setArg.dailyLimit).toBeNull();
      expect("monthlyLimit" in setArg).toBe(false);
    });

    it("keeps zero as a blocking limit", async () => {
      const { set } = mockUpdateDb([UPDATED_ROW], { dailyLimit: 100, monthlyLimit: 300 });

      await updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { dailyLimit: 0 },
      });

      expect(set).toHaveBeenCalledWith(expect.objectContaining({ dailyLimit: 0 }));
    });

    it("rejects negative or fractional limits", async () => {
      mockUpdateDb([UPDATED_ROW]);

      await expect(
        updateEmailProvider({
          id: "ep_001",
          organizationId: "org_001",
          data: { dailyLimit: -1 },
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
      await expect(
        updateEmailProvider({
          id: "ep_001",
          organizationId: "org_001",
          data: { monthlyLimit: 2.5 },
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    });

    it("throws 404 when the provider row disappears before a limit change", async () => {
      const { update } = mockUpdateDb([UPDATED_ROW], null);

      await expect(
        updateEmailProvider({
          id: "ep_ghost",
          organizationId: "org_001",
          data: { dailyLimit: 10 },
        }),
      ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
      expect(update).not.toHaveBeenCalled();
    });

    it("does not read stored limits when no limit is being changed", async () => {
      const { select } = mockUpdateDb([UPDATED_ROW]);

      await updateEmailProvider({
        id: "ep_001",
        organizationId: "org_001",
        data: { priority: 10 },
      });

      expect(select).not.toHaveBeenCalled();
    });
  });
});
