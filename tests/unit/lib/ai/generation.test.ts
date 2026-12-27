import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/plan-limits", () => ({ getOrgPlanLimitsWithDb: vi.fn() }));
vi.mock("@/lib/ai/quota", () => ({
  enforceAiQuota: vi.fn(),
  consumeBuiltinGlobalAllowance: vi.fn(),
  consumeBuiltinImageAllowance: vi.fn(),
}));
vi.mock("@/lib/ai/kill-switch", () => ({ isBuiltinAiDisabled: vi.fn() }));
vi.mock("@/lib/ai/registry", () => ({ getAiAdapter: vi.fn() }));
vi.mock("@/lib/encryption", () => ({ decrypt: vi.fn() }));
vi.mock("@/lib/ai/failover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/failover")>()),
  delay: vi.fn().mockResolvedValue(undefined),
}));

import type { D1Db } from "@/lib/db/d1-client";
import { getOrgPlanLimitsWithDb } from "@/lib/plan-limits";
import {
  enforceAiQuota,
  consumeBuiltinGlobalAllowance,
  consumeBuiltinImageAllowance,
} from "@/lib/ai/quota";
import { isBuiltinAiDisabled } from "@/lib/ai/kill-switch";
import { getAiAdapter } from "@/lib/ai/registry";
import { decrypt } from "@/lib/encryption";
import { delay } from "@/lib/ai/failover";
import { buildAiAuditMetadata, generateAiText } from "@/lib/ai/generation";
import type { AiGenerationRequest } from "@/lib/ai/generation";
import { AI_TOTAL_GENERATION_BUDGET_MS } from "@/lib/ai/config";
import {
  AiGenerationError,
  AiProviderError,
  EMPTY_AI_USAGE,
  type AiAdapter,
  type AiGenerationResult,
} from "@/lib/ai/types";

const mockedPlanLimits = vi.mocked(getOrgPlanLimitsWithDb);
const mockedEnforceQuota = vi.mocked(enforceAiQuota);
const mockedConsumeBuiltin = vi.mocked(consumeBuiltinGlobalAllowance);
const mockedConsumeBuiltinImage = vi.mocked(consumeBuiltinImageAllowance);
const mockedKillSwitch = vi.mocked(isBuiltinAiDisabled);
const mockedGetAdapter = vi.mocked(getAiAdapter);
const mockedDecrypt = vi.mocked(decrypt);
const mockedDelay = vi.mocked(delay);

const OPENAI = { provider: "openai", model: "gpt-6-luna" };
const GEMINI = { provider: "google-gemini", model: "gemini-3.5-flash-lite" };
const BUILTIN = { provider: "builtin", model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast" };
const MESSAGES = [
  { role: "system" as const, content: "rules" },
  { role: "user" as const, content: "draft an email" },
];

const OK_RESULT: AiGenerationResult = {
  text: "Subject: hi\n\nbody",
  provider: "openai",
  model: "gpt-6-luna",
  usage: EMPTY_AI_USAGE,
  latencyMs: 12,
  requestId: "req_1",
  finishReason: "stop",
};

interface FakeDb {
  db: D1Db;
  select: ReturnType<typeof vi.fn>;
}

function fakeDb(rows: { provider: string; encryptedApiKey: string }[] = []): FakeDb {
  const select = vi.fn(() => ({
    from: () => ({ where: () => Promise.resolve(rows) }),
  }));
  return { db: { select } as unknown as D1Db, select };
}

function installAdapters(
  adapters: Record<string, (input: unknown, credentials?: unknown) => Promise<AiGenerationResult>>,
): void {
  mockedGetAdapter.mockImplementation((slug: string) => {
    const generateText = adapters[slug];
    if (!generateText) return null;
    return {
      slug,
      displayName: slug,
      requiresOwnCredentials: slug !== "builtin",
      generateText: generateText as AiAdapter["generateText"],
    };
  });
}

function request(overrides: Partial<AiGenerationRequest> = {}): AiGenerationRequest {
  return {
    organizationId: "org_001",
    primary: OPENAI,
    messages: MESSAGES,
    ...overrides,
  };
}

function storedKey(provider: string): { provider: string; encryptedApiKey: string } {
  return { provider, encryptedApiKey: `enc_${provider}` };
}

describe("generateAiText", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedPlanLimits.mockResolvedValue({ aiRequestsPerDay: 25 } as unknown as Awaited<
      ReturnType<typeof getOrgPlanLimitsWithDb>
    >);
    mockedEnforceQuota.mockResolvedValue({ limit: 25, remaining: 24 });
    mockedConsumeBuiltin.mockResolvedValue({ remaining: 100 });
    mockedConsumeBuiltinImage.mockResolvedValue({ remaining: 50 });
    mockedKillSwitch.mockResolvedValue(false);
    mockedDecrypt.mockImplementation(async (value: string) => `plain_${value}`);
    mockedDelay.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("generates with the primary target and charges the plan quota exactly once", async () => {
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: generateText });
    const { db } = fakeDb([storedKey("openai")]);

    const outcome = await generateAiText(db, request({ maxOutputTokens: 256 }));

    expect(outcome.result.text).toBe("Subject: hi\n\nbody");
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.attempts[0]).toMatchObject({
      provider: "openai",
      model: "gpt-6-luna",
      outcome: "succeeded",
      code: null,
    });
    expect(outcome.fallbackUsed).toBe(false);
    expect(mockedEnforceQuota).toHaveBeenCalledTimes(1);
    expect(mockedEnforceQuota).toHaveBeenCalledWith({
      organizationId: "org_001",
      provider: "openai",
      planDailyLimit: 25,
    });
    expect(generateText).toHaveBeenCalledWith(
      { model: "gpt-6-luna", messages: MESSAGES, maxOutputTokens: 256 },
      { apiKey: "plain_enc_openai" },
    );
  });

  it("uses the built-in provider without loading or decrypting credentials", async () => {
    const generateText = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "builtin" });
    installAdapters({ builtin: generateText });
    const { db, select } = fakeDb();

    await generateAiText(db, request({ primary: BUILTIN }));

    expect(select).not.toHaveBeenCalled();
    expect(mockedDecrypt).not.toHaveBeenCalled();
    expect(generateText).toHaveBeenCalledWith(expect.anything(), undefined);
  });

  it("fails before the provider call when no personal key is stored", async () => {
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: generateText });
    const { db } = fakeDb([]);

    await expect(generateAiText(db, request())).rejects.toMatchObject({
      code: "PERSONAL_KEY_MISSING",
      name: "AiGenerationError",
    });
    expect(generateText).not.toHaveBeenCalled();
  });

  it("fails with a replace-the-key message when decryption fails", async () => {
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: generateText });
    mockedDecrypt.mockRejectedValueOnce(new Error("bad ciphertext"));
    const { db } = fakeDb([storedKey("openai")]);

    try {
      await generateAiText(db, request());
      expect.unreachable("expected PERSONAL_KEY_MISSING");
    } catch (error) {
      expect(error).toBeInstanceOf(AiGenerationError);
      expect((error as AiGenerationError).code).toBe("PERSONAL_KEY_MISSING");
      expect((error as Error).message).toMatch(/Save it again/);
      expect((error as Error).message).not.toContain("enc_openai");
    }
  });

  it("fails over to the configured target after a transient failure", async () => {
    const primary = vi
      .fn()
      .mockRejectedValue(
        new AiProviderError("RATE_LIMITED", "slow down", { retryAfterSeconds: 1 }),
      );
    const fallback = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "google-gemini" });
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    const outcome = await generateAiText(db, request({ fallbacks: [GEMINI] }));

    expect(outcome.fallbackUsed).toBe(true);
    expect(
      outcome.attempts.map((attempt) => [attempt.provider, attempt.outcome, attempt.code]),
    ).toEqual([
      ["openai", "failed", "RATE_LIMITED"],
      ["google-gemini", "succeeded", null],
    ]);
    expect(mockedEnforceQuota).toHaveBeenCalledTimes(1);
    expect(mockedDelay).toHaveBeenCalledWith(1_000);
  });

  it("does not fail over after an authentication failure", async () => {
    const primary = vi.fn().mockRejectedValue(new AiProviderError("AUTH_FAILED", "bad key"));
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    await expect(generateAiText(db, request({ fallbacks: [GEMINI] }))).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each(["TIMEOUT", "NETWORK"] as const)(
    "never replays an ambiguous %s failure",
    async (code) => {
      const primary = vi.fn().mockRejectedValue(new AiProviderError(code, "ambiguous"));
      const fallback = vi.fn().mockResolvedValue(OK_RESULT);
      installAdapters({ openai: primary, "google-gemini": fallback });
      const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

      await expect(generateAiText(db, request({ fallbacks: [GEMINI] }))).rejects.toMatchObject({
        code,
      });
      expect(fallback).not.toHaveBeenCalled();
    },
  );

  it("stops the chain instead of waiting out a long Retry-After", async () => {
    const primary = vi
      .fn()
      .mockRejectedValue(new AiProviderError("RATE_LIMITED", "wait", { retryAfterSeconds: 600 }));
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    await expect(generateAiText(db, request({ fallbacks: [GEMINI] }))).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
    expect(fallback).not.toHaveBeenCalled();
    expect(mockedDelay).not.toHaveBeenCalled();
  });

  it("stops failing over once the total generation budget is exhausted", async () => {
    const primary = vi.fn().mockRejectedValue(new AiProviderError("UNAVAILABLE", "down"));
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);
    const start = 1_700_000_000_000;
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValueOnce(start)
      .mockReturnValueOnce(start)
      .mockReturnValueOnce(start)
      .mockReturnValue(start + AI_TOTAL_GENERATION_BUDGET_MS);

    await expect(generateAiText(db, request({ fallbacks: [GEMINI] }))).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
    expect(fallback).not.toHaveBeenCalled();
    now.mockRestore();
  });

  it("blocks a built-in primary at the kill switch before any quota or provider work", async () => {
    mockedKillSwitch.mockResolvedValue(true);
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ builtin: generateText });
    const { db } = fakeDb();

    await expect(generateAiText(db, request({ primary: BUILTIN }))).rejects.toMatchObject({
      code: "KILL_SWITCH",
    });
    expect(mockedEnforceQuota).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });

  it("blocks a built-in fallback at the kill switch", async () => {
    mockedKillSwitch.mockResolvedValue(true);
    const primary = vi.fn().mockRejectedValue(new AiProviderError("OVERLOADED", "busy"));
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, builtin: fallback });
    const { db } = fakeDb([storedKey("openai")]);

    await expect(generateAiText(db, request({ fallbacks: [BUILTIN] }))).rejects.toMatchObject({
      code: "KILL_SWITCH",
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("consumes the operator allowance only when a built-in fallback actually runs", async () => {
    const primary = vi.fn().mockRejectedValue(new AiProviderError("UNAVAILABLE", "down"));
    const fallback = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "builtin" });
    installAdapters({ openai: primary, builtin: fallback });
    const { db } = fakeDb([storedKey("openai")]);

    const outcome = await generateAiText(db, request({ fallbacks: [BUILTIN] }));

    expect(outcome.fallbackUsed).toBe(true);
    expect(mockedConsumeBuiltin).toHaveBeenCalledTimes(1);
  });

  it("does not consume the operator allowance for a BYOK-only chain", async () => {
    installAdapters({ openai: vi.fn().mockResolvedValue(OK_RESULT) });
    const { db } = fakeDb([storedKey("openai")]);

    await generateAiText(db, request());

    expect(mockedConsumeBuiltin).not.toHaveBeenCalled();
  });

  it("rejects a configuration that is not in the catalog before spending quota", async () => {
    const { db } = fakeDb();

    await expect(
      generateAiText(db, request({ primary: { provider: "deepseek", model: "deepseek-chat" } })),
    ).rejects.toMatchObject({ code: "INVALID_CONFIG", name: "AiGenerationError" });
    expect(mockedEnforceQuota).not.toHaveBeenCalled();
  });

  it("reports an unsupported-but-catalogued provider as INVALID_CONFIG", async () => {
    installAdapters({ openai: vi.fn().mockResolvedValue(OK_RESULT) });
    const { db } = fakeDb([storedKey("openai")]);

    await expect(
      generateAiText(
        db,
        request({ primary: { provider: "anthropic", model: "claude-haiku-5-5" } }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("treats unusable model output as a transient malformed failure", async () => {
    const primary = vi.fn().mockResolvedValue({ ...OK_RESULT, text: "no subject here" });
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    const outcome = await generateAiText(
      db,
      request({
        fallbacks: [GEMINI],
        validateOutput: (text) => {
          if (!text.startsWith("Subject:")) {
            throw new AiProviderError("MALFORMED", "The model returned no subject line");
          }
        },
      }),
    );

    expect(outcome.attempts.map((attempt) => attempt.code)).toEqual(["MALFORMED", null]);
    expect(outcome.result.text).toBe("Subject: hi\n\nbody");
  });

  it("rethrows an unexpected adapter exception without failing over", async () => {
    const primary = vi.fn().mockRejectedValue(new TypeError("adapter bug"));
    const fallback = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    await expect(generateAiText(db, request({ fallbacks: [GEMINI] }))).rejects.toThrow(
      "adapter bug",
    );
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("generateAiText (multimodal attachments)", () => {
  const VISION_BUILTIN = { provider: "builtin", model: "@cf/meta/llama-3.2-11b-vision-instruct" };

  function imageAttachment(allowedProviders: string[], id = "att_001") {
    return {
      id,
      mimeType: "image/png",
      byteSize: 1024,
      base64: "QUJD",
      allowedProviders,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mockedPlanLimits.mockResolvedValue({ aiRequestsPerDay: 25 } as unknown as Awaited<
      ReturnType<typeof getOrgPlanLimitsWithDb>
    >);
    mockedEnforceQuota.mockResolvedValue({ limit: 25, remaining: 24 });
    mockedConsumeBuiltin.mockResolvedValue({ remaining: 100 });
    mockedConsumeBuiltinImage.mockResolvedValue({ remaining: 50 });
    mockedKillSwitch.mockResolvedValue(false);
    mockedDecrypt.mockImplementation(async (value: string) => `plain_${value}`);
    mockedDelay.mockResolvedValue(undefined);
  });

  it("passes the attachments to a target that may receive them", async () => {
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: generateText });
    const { db } = fakeDb([storedKey("openai")]);
    const attachment = imageAttachment(["openai"]);

    const outcome = await generateAiText(db, request({ attachments: [attachment] }));

    expect(outcome.attachmentCount).toBe(1);
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({ attachments: [attachment] }),
      { apiKey: "plain_enc_openai" },
    );
  });

  it("skips a target whose model cannot read images and uses the next target", async () => {
    const primary = vi.fn().mockResolvedValue(OK_RESULT);
    const fallback = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "google-gemini" });
    installAdapters({ builtin: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("google-gemini")]);

    const outcome = await generateAiText(
      db,
      request({
        primary: { provider: "builtin", model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast" },
        fallbacks: [GEMINI],
        attachments: [imageAttachment(["google-gemini"])],
      }),
    );

    expect(primary).not.toHaveBeenCalled();
    expect(outcome.attempts.map((attempt) => [attempt.provider, attempt.outcome])).toEqual([
      ["builtin", "skipped"],
      ["google-gemini", "succeeded"],
    ]);
    expect(outcome.attachmentCount).toBe(1);
  });

  it("skips a target that is not authorized for the file", async () => {
    const primary = vi.fn().mockResolvedValue(OK_RESULT);
    const fallback = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "google-gemini" });
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    const outcome = await generateAiText(
      db,
      request({
        fallbacks: [GEMINI],
        attachments: [imageAttachment(["google-gemini"])],
      }),
    );

    expect(primary).not.toHaveBeenCalled();
    expect(outcome.attempts.map((attempt) => [attempt.provider, attempt.outcome])).toEqual([
      ["openai", "skipped"],
      ["google-gemini", "succeeded"],
    ]);
  });

  it("fails when no configured target may receive the attachments", async () => {
    const generateText = vi.fn().mockResolvedValue(OK_RESULT);
    installAdapters({ openai: generateText });
    const { db } = fakeDb([storedKey("openai")]);

    await expect(
      generateAiText(db, request({ attachments: [imageAttachment(["anthropic"])] })),
    ).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect(generateText).not.toHaveBeenCalled();
  });

  it("does not consume a failover attempt for a skipped target", async () => {
    const primary = vi.fn().mockRejectedValue(new AiProviderError("RATE_LIMITED", "slow down"));
    const fallback = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "google-gemini" });
    installAdapters({ openai: primary, "google-gemini": fallback });
    const { db } = fakeDb([storedKey("openai"), storedKey("google-gemini")]);

    const outcome = await generateAiText(
      db,
      request({
        fallbacks: [GEMINI],
        attachments: [imageAttachment(["openai", "google-gemini"])],
      }),
    );

    expect(outcome.attempts.map((attempt) => attempt.outcome)).toEqual(["failed", "succeeded"]);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("consumes the built-in image allowance for an image-bearing built-in attempt", async () => {
    const generateText = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "builtin" });
    installAdapters({ builtin: generateText });
    const { db } = fakeDb();

    await generateAiText(
      db,
      request({
        primary: VISION_BUILTIN,
        attachments: [imageAttachment(["builtin"])],
      }),
    );

    expect(mockedConsumeBuiltinImage).toHaveBeenCalledTimes(1);
  });

  it("does not consume the built-in image allowance for a text-only request", async () => {
    const generateText = vi.fn().mockResolvedValue({ ...OK_RESULT, provider: "builtin" });
    installAdapters({ builtin: generateText });
    const { db } = fakeDb();

    await generateAiText(db, request({ primary: BUILTIN }));

    expect(mockedConsumeBuiltinImage).not.toHaveBeenCalled();
  });

  it("rejects more attachments than the per-request cap", async () => {
    const attachments = Array.from({ length: 5 }, (_value, index) =>
      imageAttachment(["openai"], `att_${index}`),
    );

    await expect(generateAiText(fakeDb().db, request({ attachments }))).rejects.toMatchObject({
      code: "INVALID_CONFIG",
    });
  });

  it("rejects attachments whose combined size exceeds the per-request cap", async () => {
    const oversized = Array.from({ length: 2 }, (_value, index) => ({
      id: `att_${index}`,
      mimeType: "image/png",
      byteSize: 5 * 1024 * 1024,
      base64: "QUJD",
      allowedProviders: ["openai"],
    }));

    await expect(
      generateAiText(fakeDb().db, request({ attachments: oversized })),
    ).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});

describe("buildAiAuditMetadata", () => {
  it("records provider, model, and attempt outcomes without prompts or drafts", () => {
    const metadata = buildAiAuditMetadata({
      result: OK_RESULT,
      fallbackUsed: true,
      attachmentCount: 0,
      attempts: [
        {
          provider: "openai",
          model: "gpt-6-luna",
          outcome: "failed",
          code: "RATE_LIMITED",
          latencyMs: 5,
        },
        {
          provider: "google-gemini",
          model: "gemini-3.5-flash-lite",
          outcome: "succeeded",
          code: null,
          latencyMs: 30,
        },
      ],
    });

    expect(metadata).toEqual({
      provider: "openai",
      model: "gpt-6-luna",
      attemptCount: 2,
      fallbackUsed: true,
      attempts: [
        { provider: "openai", model: "gpt-6-luna", outcome: "failed", code: "RATE_LIMITED" },
        {
          provider: "google-gemini",
          model: "gemini-3.5-flash-lite",
          outcome: "succeeded",
          code: null,
        },
      ],
    });
    expect(JSON.stringify(metadata)).not.toContain("Subject:");
  });
});
