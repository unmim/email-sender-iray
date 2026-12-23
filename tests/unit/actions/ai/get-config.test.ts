import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getAiConfig } from "@/actions/ai/get-config";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

function mockSelectResult(perCall: unknown[][]): void {
  let call = 0;
  const next = () => perCall[call++] ?? [];
  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => {
          const rows = next();
          const thenable = {
            limit: () => Promise.resolve(rows),
            then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
          };
          return thenable;
        }),
      })),
    })),
  } as unknown as ReturnType<typeof getDb>);
}

describe("getAiConfig", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({ role: "owner", userId: "u1" } as never);
  });

  it("returns the disabled/builtin defaults when no settings exist", async () => {
    mockSelectResult([[], []]);

    const config = await getAiConfig("org_001");

    expect(config).toEqual({
      mode: "disabled",
      provider: "builtin",
      model: BUILTIN_MODEL,
      fallbackModels: [],
      invalidFallbackModels: [],
      allowedProfileIds: [],
      hasPersonalKey: false,
      keyedProviders: [],
    });
  });

  it("returns stored settings, model, fallbacks, and every keyed provider", async () => {
    mockSelectResult([
      [
        {
          mode: "ask",
          provider: "openai",
          model: "gpt-6.1-terra",
          fallbackModels: JSON.stringify([
            { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
          ]),
          allowedProfileIds: JSON.stringify(["rp_1"]),
        },
      ],
      [{ provider: "openai" }, { provider: "google-gemini" }],
    ]);

    const config = await getAiConfig("org_001");

    expect(config).toEqual({
      mode: "ask",
      provider: "openai",
      model: "gpt-6.1-terra",
      fallbackModels: [{ provider: "google-gemini", model: "gemini-3.5-flash-lite" }],
      invalidFallbackModels: [],
      allowedProfileIds: ["rp_1"],
      hasPersonalKey: true,
      keyedProviders: ["openai", "google-gemini"],
    });
  });

  it("reports stored fallbacks that the catalog no longer supports", async () => {
    mockSelectResult([
      [
        {
          mode: "ask",
          provider: "openai",
          model: "gpt-6-luna",
          fallbackModels: JSON.stringify([
            { provider: "openai", model: "gpt-2" },
            { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
          ]),
          allowedProfileIds: "[]",
        },
      ],
      [],
    ]);

    const config = await getAiConfig("org_001");

    expect(config.fallbackModels).toEqual([
      { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
    ]);
    expect(config.invalidFallbackModels).toEqual(["openai/gpt-2"]);
  });

  it("flags an invalid stored mode back to disabled and resets an unknown provider", async () => {
    mockSelectResult([
      [
        {
          mode: "yolo",
          provider: "deepseek",
          model: "x",
          fallbackModels: "[]",
          allowedProfileIds: "[]",
        },
      ],
      [],
    ]);

    const config = await getAiConfig("org_001");

    expect(config.mode).toBe("disabled");
    expect(config.provider).toBe("builtin");
    expect(config.model).toBe(BUILTIN_MODEL);
  });

  it("falls back to the provider default when the stored model is no longer in the catalog", async () => {
    mockSelectResult([
      [
        {
          mode: "ask",
          provider: "anthropic",
          model: "claude-2",
          fallbackModels: "not-json",
          allowedProfileIds: "[]",
        },
      ],
      [],
    ]);

    const config = await getAiConfig("org_001");

    expect(config.model).toBe("claude-haiku-5-5");
    expect(config.fallbackModels).toEqual([]);
  });

  it("requires an organization id", async () => {
    mockSelectResult([[], []]);

    await expect(getAiConfig("")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
