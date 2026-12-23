import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { updateAiConfig } from "@/actions/ai/update-config";
import { aiProviderKeys, recipientProfiles } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

function settingsRow(overrides: Record<string, unknown> = {}) {
  return {
    mode: "ask",
    provider: "builtin",
    model: BUILTIN_MODEL,
    fallbackModels: "[]",
    allowedProfileIds: "[]",
    ...overrides,
  };
}

interface DbOptions {
  ownedProfiles?: { id: string }[];
  settingsRows?: unknown[];
  keyRows?: { provider: string }[];
  conflict?: boolean;
}

function mockDb(options: DbOptions): { writes: Record<string, unknown>[] } {
  const writes: Record<string, unknown>[] = [];
  const state: { settings: Record<string, unknown> | null } = {
    settings: options.settingsRows?.[0]
      ? { ...(options.settingsRows[0] as Record<string, unknown>) }
      : null,
  };

  const insertValues = vi.fn((values: Record<string, unknown>) => {
    if (options.conflict) {
      throw new Error("Failed query: insert", {
        cause: new Error("D1_ERROR: UNIQUE constraint failed: ai_settings.organization_id"),
      });
    }
    writes.push(values);
    state.settings = { ...values };
    return { returning: vi.fn().mockResolvedValue([]) };
  });

  const updateSet = vi.fn((values: Record<string, unknown>) => {
    writes.push(values);
    state.settings = { ...(state.settings ?? {}), ...values };
    return { where: vi.fn().mockResolvedValue([]) };
  });

  const from = vi.fn((table: unknown) => {
    if (table === recipientProfiles) {
      return { where: () => Promise.resolve(options.ownedProfiles ?? []) };
    }
    if (table === aiProviderKeys) {
      return { where: () => Promise.resolve(options.keyRows ?? []) };
    }
    return {
      where: () => ({
        limit: () => Promise.resolve(state.settings ? [state.settings] : []),
      }),
    };
  });

  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({ from })),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
    update: vi.fn().mockReturnValue({ set: updateSet }),
  } as unknown as ReturnType<typeof getDb>);
  return { writes };
}

describe("updateAiConfig", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("creates settings on first save with the provider's default model", async () => {
    const { writes } = mockDb({ settingsRows: [] });

    const config = await updateAiConfig({ organizationId: "org_001", mode: "ask" });

    expect(config.mode).toBe("ask");
    expect(config.provider).toBe("builtin");
    expect(config.model).toBe(BUILTIN_MODEL);
    expect(writes[0]).toMatchObject({ mode: "ask", model: BUILTIN_MODEL, fallbackModels: "[]" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai_settings.updated" }),
    );
  });

  it("stores the allowed list when every id belongs to the organization", async () => {
    mockDb({
      ownedProfiles: [{ id: "rp_1" }, { id: "rp_2" }],
      settingsRows: [
        settingsRow({ mode: "allow", allowedProfileIds: JSON.stringify(["rp_1", "rp_2"]) }),
      ],
    });

    const config = await updateAiConfig({
      organizationId: "org_001",
      allowedProfileIds: ["rp_1", "rp_2", "rp_1"],
    });

    expect(config.allowedProfileIds).toEqual(["rp_1", "rp_2"]);
  });

  it("rejects an allowed list containing profiles from other organizations", async () => {
    mockDb({ ownedProfiles: [{ id: "rp_1" }] });

    try {
      await updateAiConfig({
        organizationId: "org_001",
        allowedProfileIds: ["rp_1", "rp_foreign"],
      });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
      expect((error as Error).message).toMatch(/Unknown profile/);
    }
  });

  it("rejects invalid modes, unknown providers, and malformed allowed lists", async () => {
    for (const input of [
      { mode: "whenever" },
      { provider: "deepseek" },
      { allowedProfileIds: Array.from({ length: 201 }, (_, i) => `rp_${i}`) },
      { allowedProfileIds: "not-an-array" as unknown as string[] },
    ]) {
      mockDb({});
      try {
        await updateAiConfig({ organizationId: "org_001", ...input });
        expect.unreachable(`expected rejection for ${JSON.stringify(input)}`);
      } catch (error) {
        expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
      }
    }
  });

  it("rejects a model that does not belong to the selected provider", async () => {
    mockDb({ settingsRows: [settingsRow()] });

    await expect(
      updateAiConfig({ organizationId: "org_001", model: "claude-sonnet-5-5" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("uses the new provider's default model when the provider changes", async () => {
    const { writes } = mockDb({ settingsRows: [settingsRow()] });

    const config = await updateAiConfig({ organizationId: "org_001", provider: "openai" });

    expect(config.provider).toBe("openai");
    expect(config.model).toBe("gpt-6-luna");
    expect(writes[0]).toMatchObject({ provider: "openai", model: "gpt-6-luna" });
  });

  it("keeps an explicitly selected model when the provider does not change", async () => {
    mockDb({
      settingsRows: [settingsRow({ provider: "openai", model: "gpt-6.1-sol" })],
    });

    const config = await updateAiConfig({ organizationId: "org_001", mode: "allow" });

    expect(config.provider).toBe("openai");
    expect(config.model).toBe("gpt-6.1-sol");
  });

  it("stores a fallback that has a stored key and a different model", async () => {
    const { writes } = mockDb({
      settingsRows: [settingsRow()],
      keyRows: [{ provider: "google-gemini" }],
    });

    const config = await updateAiConfig({
      organizationId: "org_001",
      fallbackModels: [{ provider: "google-gemini", model: "gemini-3.5-flash-lite" }],
    });

    expect(config.fallbackModels).toEqual([
      { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
    ]);
    expect(writes[0]?.fallbackModels).toBe(
      JSON.stringify([{ provider: "google-gemini", model: "gemini-3.5-flash-lite" }]),
    );
  });

  it("rejects a fallback provider without a stored key", async () => {
    mockDb({ settingsRows: [settingsRow()], keyRows: [] });

    await expect(
      updateAiConfig({
        organizationId: "org_001",
        fallbackModels: [{ provider: "anthropic", model: "claude-haiku-5-5" }],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("rejects a fallback identical to the primary model", async () => {
    mockDb({
      settingsRows: [settingsRow({ provider: "openai", model: "gpt-6-luna" })],
      keyRows: [{ provider: "openai" }],
    });

    await expect(
      updateAiConfig({
        organizationId: "org_001",
        fallbackModels: [{ provider: "openai", model: "gpt-6-luna" }],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("rejects duplicate, unknown, and excessive fallbacks", async () => {
    const cases = [
      [
        { provider: "openai", model: "gpt-6-luna" },
        { provider: "openai", model: "gpt-6-luna" },
        { provider: "anthropic", model: "claude-haiku-5-5" },
      ],
      [{ provider: "deepseek", model: "deepseek-chat" }],
      [{ provider: "openai", model: "gpt-2" }],
      "not-an-array",
    ];

    for (const fallbackModels of cases) {
      mockDb({
        settingsRows: [settingsRow()],
        keyRows: [{ provider: "openai" }, { provider: "anthropic" }],
      });
      await expect(
        updateAiConfig({ organizationId: "org_001", fallbackModels }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
  });

  it("rejects more fallbacks than the failover chain allows", async () => {
    mockDb({ settingsRows: [settingsRow()], keyRows: [{ provider: "openai" }] });

    await expect(
      updateAiConfig({
        organizationId: "org_001",
        fallbackModels: Array.from({ length: 5 }, (_, index) => ({
          provider: "openai",
          model: `gpt-6.${index}`,
        })),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("keeps the stored fallbacks when the patch does not mention them", async () => {
    mockDb({
      settingsRows: [
        settingsRow({
          provider: "openai",
          model: "gpt-6-luna",
          fallbackModels: JSON.stringify([{ provider: "builtin", model: BUILTIN_MODEL }]),
        }),
      ],
      keyRows: [{ provider: "openai" }],
    });

    const config = await updateAiConfig({ organizationId: "org_001", mode: "allow" });

    expect(config.fallbackModels).toEqual([{ provider: "builtin", model: BUILTIN_MODEL }]);
  });

  it("allows a built-in fallback without any stored key", async () => {
    mockDb({ settingsRows: [settingsRow({ provider: "openai", model: "gpt-6-luna" })] });

    const config = await updateAiConfig({
      organizationId: "org_001",
      fallbackModels: [{ provider: "builtin", model: BUILTIN_MODEL }],
    });

    expect(config.fallbackModels).toEqual([{ provider: "builtin", model: BUILTIN_MODEL }]);
  });

  it("reports a conflict when another settings row already exists", async () => {
    mockDb({ settingsRows: [], conflict: true });

    try {
      await updateAiConfig({ organizationId: "org_001", mode: "ask" });
      expect.unreachable("expected CONFLICT");
    } catch (error) {
      const conflict = error as { code?: string; statusCode?: number };
      expect(conflict.code).toBe("CONFLICT");
      expect(conflict.statusCode).toBe(409);
    }
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb({});

    try {
      await updateAiConfig({ organizationId: "org_001", mode: "ask" });
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
  });

  it("reports every stored keyed provider after a settings save", async () => {
    mockDb({
      settingsRows: [settingsRow({ provider: "google-gemini", model: "gemini-3.5-flash-lite" })],
      keyRows: [{ provider: "google-gemini" }, { provider: "openai" }],
    });

    const config = await updateAiConfig({ organizationId: "org_001", mode: "ask" });

    expect(config.hasPersonalKey).toBe(true);
    expect(config.keyedProviders).toEqual(["google-gemini", "openai"]);
  });

  it("reports no personal key when none is stored", async () => {
    mockDb({ settingsRows: [settingsRow()], keyRows: [] });

    const config = await updateAiConfig({ organizationId: "org_001", mode: "ask" });

    expect(config.hasPersonalKey).toBe(false);
    expect(config.keyedProviders).toEqual([]);
  });
});
