import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/encryption", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/encryption")>()),
  encrypt: vi.fn().mockResolvedValue("enc_backend|abc123"),
  decrypt: vi.fn().mockResolvedValue("test-key-123"),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { encrypt } from "@/lib/encryption";
import { saveAiApiKey, deleteAiApiKey } from "@/actions/ai/save-key";
import { aiProviderKeys } from "@/lib/db/schema";
import { fakeGenericApiKey, fakeOpenAiApiKey } from "../../../helpers/fake-keys";

const PROVIDER_KEY = fakeGenericApiKey("provider");

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedEncrypt = vi.mocked(encrypt);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

interface DbOptions {
  existingKey?: unknown[];
  settingsRows?: unknown[];
  deleted?: unknown[];
}

function mockDb(options: DbOptions): {
  values: ReturnType<typeof vi.fn>;
  updateSet: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  const updateSet = vi.fn().mockReturnThis();
  const from = vi.fn((table: unknown) => ({
    where: () => ({
      limit: () =>
        Promise.resolve(
          table === aiProviderKeys ? (options.existingKey ?? []) : (options.settingsRows ?? []),
        ),
    }),
  }));
  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({ from })),
    insert: vi.fn().mockReturnValue({ values }),
    update: vi.fn().mockReturnValue({
      set: updateSet,
      where: vi.fn().mockResolvedValue([]),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(options.deleted ?? []),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return { values, updateSet };
}

describe("saveAiApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(encrypt).mockResolvedValue("enc_backend|abc123");
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it.each(["google-gemini", "openai", "anthropic"])(
    "encrypts and stores a key for %s",
    async (provider) => {
      const { values } = mockDb({ existingKey: [] });

      const result = await saveAiApiKey({
        organizationId: "org_001",
        provider,
        apiKey: PROVIDER_KEY,
      });

      expect(result).toEqual({ saved: true });
      expect(mockedEncrypt).toHaveBeenCalledWith(PROVIDER_KEY);
      const payload = values.mock.calls[0]?.[0] as {
        organizationId: string;
        provider: string;
        encryptedApiKey: string;
      };
      expect(payload.organizationId).toBe("org_001");
      expect(payload.provider).toBe(provider);
      expect(payload.encryptedApiKey).not.toContain(PROVIDER_KEY);
      expect(mockedRecordAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "ai_key.saved" }),
      );
    },
  );

  it("replaces an existing key and audits the replacement", async () => {
    const { updateSet } = mockDb({ existingKey: [{ id: "key_001" }] });

    const result = await saveAiApiKey({
      organizationId: "org_001",
      provider: "openai",
      apiKey: fakeOpenAiApiKey("rotated"),
    });

    expect(result).toEqual({ saved: true });
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedApiKey: expect.any(String) }),
    );
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai_key.replaced" }),
    );
  });

  it("rejects providers that do not take personal keys", async () => {
    mockDb({});

    for (const provider of ["builtin", "deepseek", ""]) {
      await expect(
        saveAiApiKey({ organizationId: "org_001", provider, apiKey: PROVIDER_KEY }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(mockedEncrypt).not.toHaveBeenCalled();
  });

  it("rejects short keys and non-admin members", async () => {
    mockDb({});

    await expect(
      saveAiApiKey({ organizationId: "org_001", provider: "openai", apiKey: "short" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    mockedVerifyMembership.mockResolvedValue(MEMBER);
    await expect(
      saveAiApiKey({
        organizationId: "org_001",
        provider: "openai",
        apiKey: PROVIDER_KEY,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("deleteAiApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("deletes the stored key and reports it in the audit log", async () => {
    mockDb({ existingKey: [], settingsRows: [], deleted: [{ id: "key_001" }] });

    const result = await deleteAiApiKey("org_001", "google-gemini");

    expect(result).toEqual({ deleted: true });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai_key.deleted" }),
    );
  });

  it("resets the provider to built-in when the deleted key was the primary provider", async () => {
    const { updateSet } = mockDb({
      settingsRows: [
        {
          provider: "openai",
          model: "gpt-6.1-terra",
          fallbackModels: JSON.stringify([
            { provider: "openai", model: "gpt-6.1-sol" },
            { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
          ]),
        },
      ],
      deleted: [{ id: "key_001" }],
    });

    await deleteAiApiKey("org_001", "openai");

    const patch = updateSet.mock.calls[0]?.[0] as {
      provider: string;
      model: string;
      fallbackModels: string;
    };
    expect(patch.provider).toBe("builtin");
    expect(patch.model).toBe(BUILTIN_MODEL);
    expect(JSON.parse(patch.fallbackModels)).toEqual([
      { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
    ]);
  });

  it("keeps the primary provider when another provider's key is deleted", async () => {
    const { updateSet } = mockDb({
      settingsRows: [
        {
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          fallbackModels: JSON.stringify([
            { provider: "openai", model: "gpt-6-luna" },
            { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
          ]),
        },
      ],
      deleted: [{ id: "key_002" }],
    });

    await deleteAiApiKey("org_001", "openai");

    const patch = updateSet.mock.calls[0]?.[0] as {
      provider: string;
      model: string;
      fallbackModels: string;
    };
    expect(patch.provider).toBe("anthropic");
    expect(patch.model).toBe("claude-sonnet-5-5");
    expect(JSON.parse(patch.fallbackModels)).toEqual([
      { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
    ]);
  });

  it("returns an error when no key is stored", async () => {
    mockDb({ settingsRows: [], deleted: [] });

    try {
      await deleteAiApiKey("org_001", "google-gemini");
      expect.unreachable("expected an error");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });

  it("rejects providers that cannot hold a personal key", async () => {
    mockDb({});

    await expect(deleteAiApiKey("org_001", "builtin")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
  });
});
