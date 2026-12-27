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

vi.mock("@/lib/plan-limits", () => ({
  assertProviderCap: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { encryptCredentials } from "@/lib/provider-credentials";
import { assertProviderCap } from "@/lib/plan-limits";
import { recordAudit } from "@/actions/_lib/audit";
import { createEmailProvider } from "@/actions/email-providers/create";
import { PlanLimitError } from "@/domain/errors";
import { fakeResendApiKey, fakeWebhookSecret } from "../../../helpers/fake-keys";

const API_KEY = fakeResendApiKey("created");
const WEBHOOK_SECRET = fakeWebhookSecret("created");

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedEncrypt = vi.mocked(encryptCredentials);
const mockedAssertCap = vi.mocked(assertProviderCap);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const BASE_INPUT = {
  organizationId: "org_001",
  providerId: "resend",
  displayName: "Resend Prod",
  credentials: { api_key: API_KEY },
};

function mockBatchDb(): {
  batch: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  const batch = vi.fn().mockResolvedValue([]);
  mockedGetDb.mockReturnValue({
    insert: vi.fn().mockReturnThis(),
    values,
    batch,
  } as unknown as ReturnType<typeof getDb>);
  return { batch, values };
}

describe("createEmailProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedAssertCap.mockResolvedValue(undefined);
    mockedEncrypt.mockResolvedValue("enc_blob");
    mockBatchDb();
  });

  it("encrypts credentials and webhook secret, then batches the provider and health rows", async () => {
    const { batch, values } = mockBatchDb();
    mockedEncrypt.mockResolvedValueOnce("enc_creds").mockResolvedValueOnce("enc_webhook");

    const result = await createEmailProvider({
      ...BASE_INPUT,
      webhookSecret: WEBHOOK_SECRET,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001");
    expect(mockedEncrypt).toHaveBeenNthCalledWith(1, { api_key: API_KEY });
    expect(mockedEncrypt).toHaveBeenNthCalledWith(2, { secret: WEBHOOK_SECRET });
    expect(batch).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledTimes(2);

    const providerValues = values.mock.calls[0]?.[0] as Record<string, unknown>;
    const healthValues = values.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(providerValues).toMatchObject({
      organizationId: "org_001",
      providerId: "resend",
      displayName: "Resend Prod",
      encryptedCredentials: "enc_creds",
      encryptedWebhookSecret: "enc_webhook",
      encryptionKeyVersion: 1,
      isEnabled: true,
      priority: 100,
      costPerEmailMicros: "0",
      costOverrideMicros: null,
      dailyLimit: null,
      monthlyLimit: null,
    });
    expect(healthValues).toMatchObject({
      emailProviderId: providerValues.id,
      status: "healthy",
      consecutiveFailures: 0,
    });

    expect(result).toMatchObject({
      organizationId: "org_001",
      providerId: "resend",
      displayName: "Resend Prod",
      isEnabled: true,
      priority: 100,
      dailyLimit: null,
      monthlyLimit: null,
    });
    expect(result).not.toHaveProperty("encryptedCredentials");
    expect(result).not.toHaveProperty("encryptedWebhookSecret");
    expect(result).not.toHaveProperty("encryptionKeyVersion");
    expect(result.id).toBeTypeOf("string");
    expect(result.createdAt).toBeTypeOf("string");
  });

  it("persists a null webhook secret when the optional field is omitted", async () => {
    const { values } = mockBatchDb();

    const result = await createEmailProvider(BASE_INPUT);

    expect(mockedEncrypt).toHaveBeenCalledTimes(1);
    expect(mockedEncrypt).toHaveBeenCalledWith({ api_key: API_KEY });
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ encryptedWebhookSecret: null }));
    expect(result).not.toHaveProperty("encryptedWebhookSecret");
  });

  it("surfaces a batch failure as a 500 ActionError without leaking the credential or the SQL", async () => {
    const { batch } = mockBatchDb();
    batch.mockRejectedValue(
      new Error(
        `Failed query: insert into email_providers (id, encrypted_credentials) values (?, ?)\nparams: p1,enc:${API_KEY}`,
      ),
    );

    const error = await createEmailProvider(BASE_INPUT).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to save the email provider connection"),
    });
    expect((error as Error).message).not.toContain(API_KEY);
    expect((error as Error).message).not.toContain("insert into");
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("persists custom priority, limits, and disabled state", async () => {
    const { values } = mockBatchDb();

    const result = await createEmailProvider({
      ...BASE_INPUT,
      isEnabled: false,
      priority: 50,
      costOverrideMicros: "250",
      dailyLimit: 100,
      monthlyLimit: 1000,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        isEnabled: false,
        priority: 50,
        costOverrideMicros: "250",
        dailyLimit: 100,
        monthlyLimit: 1000,
        encryptedWebhookSecret: null,
      }),
    );
    expect(result).not.toHaveProperty("encryptedCredentials");
    expect(result).not.toHaveProperty("encryptedWebhookSecret");
  });

  it("throws 400 before any membership check when required fields are missing", async () => {
    await expect(createEmailProvider({ ...BASE_INPUT, organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createEmailProvider({ ...BASE_INPUT, providerId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createEmailProvider({ ...BASE_INPUT, displayName: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(
      createEmailProvider({
        ...BASE_INPUT,
        credentials: undefined as unknown as Record<string, string>,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createEmailProvider({
        ...BASE_INPUT,
        credentials: "not-an-object" as unknown as Record<string, string>,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("treats a zero cost override as the catalog list price", async () => {
    const { values } = mockBatchDb();

    await createEmailProvider({ ...BASE_INPUT, costOverrideMicros: "0" });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ costOverrideMicros: null }));
  });

  it("rejects a malformed cost override with 400 and writes nothing", async () => {
    const { batch } = mockBatchDb();

    await expect(
      createEmailProvider({ ...BASE_INPUT, costOverrideMicros: "-700" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(batch).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403 before the plan cap check", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(createEmailProvider(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedAssertCap).not.toHaveBeenCalled();
    expect(mockedEncrypt).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a provider.connected audit log after the batch succeeds", async () => {
    mockBatchDb();

    await createEmailProvider(BASE_INPUT);

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "provider.connected",
      targetType: "email_provider",
      targetId: expect.any(String),
      metadata: { providerId: "resend", displayName: "Resend Prod" },
    });
  });

  it("propagates the plan-limit error when the provider cap is reached", async () => {
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 3 connected email providers. Upgrade to connect more.",
        "maxConnectedProviders",
      ),
    );

    await expect(createEmailProvider(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
    });
    expect(mockedEncrypt).not.toHaveBeenCalled();
  });

  it("wraps credential encryption failures in a 500 ActionError", async () => {
    mockedEncrypt.mockRejectedValue(new Error("bad key material"));

    await expect(createEmailProvider(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt credentials"),
    });
  });

  it("wraps webhook secret encryption failures in a 500 ActionError", async () => {
    mockedEncrypt
      .mockResolvedValueOnce("enc_creds")
      .mockRejectedValueOnce(new Error("kms unavailable"));

    await expect(
      createEmailProvider({ ...BASE_INPUT, webhookSecret: WEBHOOK_SECRET }),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("Failed to encrypt webhook secret"),
    });
  });

  describe("send limits", () => {
    it("keeps zero as a blocking limit instead of treating it as unlimited", async () => {
      const { values } = mockBatchDb();

      const result = await createEmailProvider({
        ...BASE_INPUT,
        dailyLimit: 0,
        monthlyLimit: 10,
      });

      expect(values).toHaveBeenCalledWith(
        expect.objectContaining({ dailyLimit: 0, monthlyLimit: 10 }),
      );
      expect(result).toMatchObject({ dailyLimit: 0, monthlyLimit: 10 });
    });

    it("rejects a daily limit above the monthly limit before any membership check", async () => {
      await expect(
        createEmailProvider({ ...BASE_INPUT, dailyLimit: 200, monthlyLimit: 100 }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "dailyLimit cannot exceed monthlyLimit",
      });
      expect(mockedVerifyMembership).not.toHaveBeenCalled();
    });

    it("rejects negative and fractional limits", async () => {
      await expect(createEmailProvider({ ...BASE_INPUT, dailyLimit: -1 })).rejects.toMatchObject({
        statusCode: 400,
        code: "VALIDATION_ERROR",
      });
      await expect(createEmailProvider({ ...BASE_INPUT, monthlyLimit: 1.5 })).rejects.toMatchObject(
        { statusCode: 400, code: "VALIDATION_ERROR" },
      );
      expect(mockedVerifyMembership).not.toHaveBeenCalled();
    });
  });
});
