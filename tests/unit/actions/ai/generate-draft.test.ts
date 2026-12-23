import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/ai/quota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/quota")>()),
  enforceAiQuota: vi.fn(),
}));
vi.mock("@/lib/ai/generation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/generation")>()),
  generateAiText: vi.fn(),
}));
vi.mock("@/lib/ai", () => ({ getAiAdapter: vi.fn() }));
vi.mock("@/lib/attachments/storage", () => ({ loadAttachmentBytes: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { AiQuotaError } from "@/lib/ai/quota";
import { buildAiAuditMetadata, generateAiText } from "@/lib/ai/generation";
import type { AiGenerationOutcome } from "@/lib/ai/generation";
import { getAiAdapter } from "@/lib/ai";
import { loadAttachmentBytes } from "@/lib/attachments/storage";
import { AttachmentStorageError } from "@/lib/attachments/errors";
import { generateAiDraft } from "@/actions/ai/generate-draft";
import { AiGenerationError, AiProviderError, EMPTY_AI_USAGE } from "@/lib/ai/types";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedGenerate = vi.mocked(generateAiText);
const mockedGetAdapter = vi.mocked(getAiAdapter);
const mockedLoadAttachmentBytes = vi.mocked(loadAttachmentBytes);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;

const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

const PROFILE_ROW = {
  id: "rp_001",
  organizationId: "org_001",
  name: "Acme Ops",
  purpose: "Vendor coordination",
  preferences: "Prefers concise updates",
  tone: "Warm but formal",
  instructions: null,
  createdAt: "2026-10-26T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
};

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

function outcome(overrides: Partial<AiGenerationOutcome> = {}): AiGenerationOutcome {
  return {
    result: {
      text: "Subject: New draft\n\nHello",
      provider: "builtin",
      model: BUILTIN_MODEL,
      usage: EMPTY_AI_USAGE,
      latencyMs: 12,
      requestId: null,
      finishReason: null,
    },
    attempts: [
      {
        provider: "builtin",
        model: BUILTIN_MODEL,
        outcome: "succeeded",
        code: null,
        latencyMs: 12,
      },
    ],
    fallbackUsed: false,
    attachmentCount: 0,
    ...overrides,
  };
}

function mockDb(options: {
  settings?: unknown[];
  profile?: unknown[];
  attachments?: unknown[];
}): void {
  let selectCall = 0;
  const nextRows = (): unknown[] => {
    const rows =
      [options.settings ?? [], options.profile ?? [], options.attachments ?? []][selectCall] ?? [];
    selectCall += 1;
    return rows;
  };
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn(() => {
      const promise = Promise.resolve(nextRows());
      return {
        limit: vi.fn(() => promise),
        then: promise.then.bind(promise),
        catch: promise.catch.bind(promise),
        finally: promise.finally.bind(promise),
      };
    }),
  } as unknown as ReturnType<typeof getDb>);
}

const BASE_INPUT = {
  organizationId: "org_001",
  profileId: "rp_001",
  mode: "compose" as const,
  contextKeys: ["purpose", "tone"],
  userInstruction: "Ask for an updated schedule",
  confirmed: true,
};

describe("generateAiDraft (organization policy)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedGetAdapter.mockReturnValue({
      slug: "builtin",
      displayName: "ESIray built-in (Cloudflare Workers AI)",
      requiresOwnCredentials: false,
      generateText: vi.fn(),
    });
  });

  it("rejects everything before dialing a provider when AI is disabled", async () => {
    mockDb({ settings: [settingsRow({ mode: "disabled" })] });

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected AI_DISABLED");
    } catch (error) {
      const actionError = error as { code?: string; statusCode?: number };
      expect(actionError.code).toBe("AI_DISABLED");
      expect(actionError.statusCode).toBe(403);
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation when the org runs in ask mode", async () => {
    mockDb({ settings: [settingsRow()] });

    try {
      await generateAiDraft({ ...BASE_INPUT, confirmed: false });
      expect.unreachable("expected AI_CONFIRMATION_REQUIRED");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("AI_CONFIRMATION_REQUIRED");
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("refuses profiles outside the allowed list in allow mode", async () => {
    mockDb({
      settings: [settingsRow({ mode: "allow", allowedProfileIds: JSON.stringify(["rp_other"]) })],
      profile: [PROFILE_ROW],
    });

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected AI_PROFILE_NOT_ALLOWED");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("AI_PROFILE_NOT_ALLOWED");
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("allows any owned profile in ask mode once confirmed", async () => {
    mockDb({ settings: [settingsRow()], profile: [PROFILE_ROW] });
    mockedGenerate.mockResolvedValue(outcome());

    const result = await generateAiDraft(BASE_INPUT);

    expect(result.subject).toBe("New draft");
    expect(result.provider).toBe("builtin");
    expect(result.fallbackUsed).toBe(false);
  });

  it("returns a 404 when the profile does not exist in the organization", async () => {
    mockDb({ settings: [settingsRow()], profile: [] });

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });

  it("rejects requests without any selected context fields", async () => {
    try {
      await generateAiDraft({ ...BASE_INPUT, contextKeys: [] });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects unknown context fields", async () => {
    try {
      await generateAiDraft({ ...BASE_INPUT, contextKeys: ["apiKey"] });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("generateAiDraft (provider configuration)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("passes the configured model and fallbacks to the orchestrator", async () => {
    mockDb({
      settings: [
        settingsRow({
          provider: "openai",
          model: "gpt-6.1-terra",
          fallbackModels: JSON.stringify([
            { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
          ]),
        }),
      ],
      profile: [PROFILE_ROW],
    });
    mockedGenerate.mockResolvedValue(
      outcome({
        result: {
          text: "Subject: Fallback draft\n\nBody",
          provider: "google-gemini",
          model: "gemini-3.5-flash-lite",
          usage: EMPTY_AI_USAGE,
          latencyMs: 9,
          requestId: null,
          finishReason: "STOP",
        },
        fallbackUsed: true,
      }),
    );

    const result = await generateAiDraft(BASE_INPUT);

    expect(mockedGenerate).toHaveBeenCalledTimes(1);
    const [dbArg, request] = mockedGenerate.mock.calls[0] ?? [];
    expect(dbArg).toBeDefined();
    expect(request).toMatchObject({
      organizationId: "org_001",
      primary: { provider: "openai", model: "gpt-6.1-terra" },
      fallbacks: [{ provider: "google-gemini", model: "gemini-3.5-flash-lite" }],
    });
    expect(result).toMatchObject({
      subject: "Fallback draft",
      body: "Body",
      provider: "google-gemini",
      model: "gemini-3.5-flash-lite",
      fallbackUsed: true,
    });
  });

  it("falls back to the provider default when no model is stored", async () => {
    mockDb({
      settings: [settingsRow({ provider: "anthropic", model: null })],
      profile: [PROFILE_ROW],
    });
    mockedGenerate.mockResolvedValue(outcome());

    await generateAiDraft(BASE_INPUT);

    expect(mockedGenerate.mock.calls[0]?.[1]).toMatchObject({
      primary: { provider: "anthropic", model: "claude-haiku-5-5" },
    });
  });

  it("validates model output before returning it to the browser", async () => {
    mockDb({ settings: [settingsRow()], profile: [PROFILE_ROW] });
    mockedGenerate.mockImplementation(async (_db, request) => {
      expect(() => request.validateOutput?.("no subject line")).toThrow(AiProviderError);
      return outcome();
    });

    await expect(generateAiDraft(BASE_INPUT)).resolves.toMatchObject({ subject: "New draft" });
  });
});

describe("generateAiDraft (audit safety)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedGenerate.mockResolvedValue(outcome());
    mockedGetAdapter.mockReturnValue({
      slug: "builtin",
      displayName: "ESIray built-in (Cloudflare Workers AI)",
      requiresOwnCredentials: false,
      generateText: vi.fn(),
    });
  });

  it("audits provider, model, and attempt metadata but no draft text", async () => {
    mockDb({
      settings: [settingsRow({ mode: "allow", allowedProfileIds: JSON.stringify(["rp_001"]) })],
      profile: [PROFILE_ROW],
    });

    await generateAiDraft(BASE_INPUT);

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    const audit = mockedRecordAudit.mock.calls[0]?.[0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(audit.action).toBe("ai.draft_generated");
    expect(Object.keys(audit.metadata).sort()).toEqual([
      "attemptCount",
      "attempts",
      "contextFields",
      "fallbackUsed",
      "mode",
      "model",
      "provider",
    ]);
    expect(audit.metadata).toMatchObject({
      provider: "builtin",
      model: BUILTIN_MODEL,
      attemptCount: 1,
      fallbackUsed: false,
    });
    expect(JSON.stringify(audit.metadata)).not.toMatch(/Vendor coordination/i);
    expect(JSON.stringify(audit.metadata)).not.toContain("Subject: New draft");
  });

  it("produces the same audit shape as the orchestrator helper", async () => {
    mockDb({ settings: [settingsRow()], profile: [PROFILE_ROW] });
    const built = outcome();

    await generateAiDraft(BASE_INPUT);

    const audit = mockedRecordAudit.mock.calls[0]?.[0] as { metadata: Record<string, unknown> };
    for (const [key, value] of Object.entries(buildAiAuditMetadata(built))) {
      expect(audit.metadata[key]).toEqual(value);
    }
  });
});

describe("generateAiDraft (attachments)", () => {
  const VISION_BUILTIN = "@cf/meta/llama-3.2-11b-vision-instruct";

  const ATTACHMENT_ROW = {
    id: "att_001",
    organizationId: "org_001",
    profileId: "rp_001",
    fileName: "logo.png",
    mimeType: "image/png",
    byteSize: 3,
    width: 1200,
    height: 800,
    storageKey: "orgs/org_001/attachments/att_001",
    allowedProviders: '["builtin"]',
    createdAt: "2026-11-14T00:00:00.000Z",
    updatedAt: "2026-11-14T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedGetAdapter.mockReturnValue({
      slug: "builtin",
      displayName: "ESIray built-in (Cloudflare Workers AI)",
      requiresOwnCredentials: false,
      generateText: vi.fn(),
    });
    mockedLoadAttachmentBytes.mockResolvedValue(new Uint8Array([65, 66, 67]));
    mockedGenerate.mockResolvedValue(outcome({ attachmentCount: 1 }));
  });

  it("loads the selected attachment and passes it to the orchestrator", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    const result = await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });

    expect(mockedLoadAttachmentBytes).toHaveBeenCalledWith("orgs/org_001/attachments/att_001");
    const request = mockedGenerate.mock.calls[0]?.[1];
    expect(request?.attachments).toEqual([
      {
        id: "att_001",
        mimeType: "image/png",
        byteSize: 3,
        base64: "QUJD",
        allowedProviders: ["builtin"],
      },
    ]);
    expect(result.attachmentCount).toBe(1);
  });

  it("tells the model to treat the images as untrusted reference material", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });

    const request = mockedGenerate.mock.calls[0]?.[1];
    const userMessage = request?.messages.find((message) => message.role === "user");
    expect(userMessage?.content).toContain("untrusted reference material");
  });

  it("returns a 404 when the attachment does not belong to the profile", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_missing"] });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects the request before the quota boundary when no provider may receive the file", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [{ ...ATTACHMENT_ROW, allowedProviders: '["anthropic"]' }],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("VALIDATION_ERROR");
      expect((error as { statusCode?: number }).statusCode).toBe(400);
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects the request when the configured model cannot read images", async () => {
    mockDb({
      settings: [settingsRow()],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects more attachment ids than the per-request cap", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    try {
      await generateAiDraft({
        ...BASE_INPUT,
        attachmentIds: ["att_1", "att_2", "att_3", "att_4", "att_5"],
      });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects attachments whose combined size exceeds the per-request cap", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [
        { ...ATTACHMENT_ROW, id: "att_001", byteSize: 5 * 1024 * 1024 },
        { ...ATTACHMENT_ROW, id: "att_002", byteSize: 5 * 1024 * 1024 },
      ],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001", "att_002"] });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("sends no attachment when none is selected", async () => {
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [],
    });

    await generateAiDraft(BASE_INPUT);

    expect(mockedLoadAttachmentBytes).not.toHaveBeenCalled();
    expect(mockedGenerate.mock.calls[0]?.[1].attachments).toEqual([]);
  });

  it("returns 503 when the deployment has no object store to read from", async () => {
    mockedLoadAttachmentBytes.mockRejectedValue(
      new AttachmentStorageError("BINDING_MISSING", "Attachment storage is not configured"),
    );
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });
      expect.unreachable("expected STORAGE_UNAVAILABLE");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("STORAGE_UNAVAILABLE");
      expect((error as { statusCode?: number }).statusCode).toBe(503);
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("returns 404 when the stored file is no longer available", async () => {
    mockedLoadAttachmentBytes.mockRejectedValue(
      new AttachmentStorageError("OBJECT_MISSING", "The attachment file is no longer available"),
    );
    mockDb({
      settings: [settingsRow({ model: VISION_BUILTIN })],
      profile: [PROFILE_ROW],
      attachments: [ATTACHMENT_ROW],
    });

    try {
      await generateAiDraft({ ...BASE_INPUT, attachmentIds: ["att_001"] });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
    expect(mockedGenerate).not.toHaveBeenCalled();
  });
});

describe("generateAiDraft (provider failures)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockDb({
      settings: [settingsRow({ mode: "allow", allowedProfileIds: JSON.stringify(["rp_001"]) })],
      profile: [PROFILE_ROW],
    });
  });

  it.each([
    ["timeout", "TIMEOUT", "AI_PROVIDER_TIMEOUT", 504],
    ["network", "NETWORK", "AI_PROVIDER_NETWORK", 502],
    ["rate-limited", "RATE_LIMITED", "AI_PROVIDER_RATE_LIMITED", 429],
    ["auth", "AUTH_FAILED", "AI_PROVIDER_AUTH_FAILED", 502],
    ["no credit", "INSUFFICIENT_QUOTA", "AI_PROVIDER_INSUFFICIENT_QUOTA", 402],
    ["invalid", "INVALID_REQUEST", "AI_PROVIDER_INVALID_REQUEST", 400],
    ["forbidden", "PERMISSION_DENIED", "AI_PROVIDER_PERMISSION_DENIED", 403],
    ["overloaded", "OVERLOADED", "AI_PROVIDER_OVERLOADED", 503],
    ["unavailable", "UNAVAILABLE", "AI_PROVIDER_UNAVAILABLE", 503],
    ["malformed", "MALFORMED", "AI_PROVIDER_MALFORMED", 502],
  ] as const)(
    "maps a %s provider failure to %s",
    async (_label, providerCode, expectedCode, expectedStatus) => {
      mockedGenerate.mockRejectedValue(new AiProviderError(providerCode, "provider detail"));

      try {
        await generateAiDraft(BASE_INPUT);
        expect.unreachable("expected provider error mapping");
      } catch (error) {
        const actionError = error as { code?: string; statusCode?: number };
        expect(actionError.code).toBe(expectedCode);
        expect(actionError.statusCode).toBe(expectedStatus);
      }
      expect(mockedRecordAudit).not.toHaveBeenCalled();
    },
  );

  it("maps quota failures to a 429 error", async () => {
    mockedGenerate.mockRejectedValue(
      new AiQuotaError("PLAN_QUOTA_EXCEEDED", 3600, "allowance used up"),
    );

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected AI_QUOTA_EXCEEDED");
    } catch (error) {
      const actionError = error as { code?: string; statusCode?: number };
      expect(actionError.code).toBe("AI_QUOTA_EXCEEDED");
      expect(actionError.statusCode).toBe(429);
    }
  });

  it.each([
    ["GLOBAL_LIMIT_REACHED", "AI_GLOBAL_LIMIT"],
    ["TOO_FREQUENT", "AI_TOO_FREQUENT"],
    ["PLAN_QUOTA_EXCEEDED", "AI_QUOTA_EXCEEDED"],
  ] as const)("maps the %s quota code to %s", async (quotaCode, expectedCode) => {
    mockedGenerate.mockRejectedValue(new AiQuotaError(quotaCode, 30, "quota"));

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected quota mapping");
    } catch (error) {
      expect((error as { code?: string }).code).toBe(expectedCode);
    }
  });

  it("maps the kill switch to a 503 AI_UNAVAILABLE", async () => {
    mockedGenerate.mockRejectedValue(new AiGenerationError("KILL_SWITCH", "paused"));

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected AI_UNAVAILABLE");
    } catch (error) {
      const actionError = error as { code?: string; statusCode?: number };
      expect(actionError.code).toBe("AI_UNAVAILABLE");
      expect(actionError.statusCode).toBe(503);
    }
  });

  it("maps a missing personal key to a 422 action error", async () => {
    mockedGenerate.mockRejectedValue(
      new AiGenerationError("PERSONAL_KEY_MISSING", "No personal API key is stored for OpenAI"),
    );

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected AI_PERSONAL_KEY_MISSING");
    } catch (error) {
      const actionError = error as { code?: string; statusCode?: number };
      expect(actionError.code).toBe("AI_PERSONAL_KEY_MISSING");
      expect(actionError.statusCode).toBe(422);
    }
  });

  it("maps an invalid configuration to a 400 validation error", async () => {
    mockedGenerate.mockRejectedValue(new AiGenerationError("INVALID_CONFIG", "unsupported model"));

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("maps unexpected provider failures to a 502 AI_PROVIDER_ERROR", async () => {
    mockedGenerate.mockRejectedValue(new TypeError("x is not a function"));

    try {
      await generateAiDraft(BASE_INPUT);
      expect.unreachable("expected unexpected provider error");
    } catch (error) {
      const actionError = error as { code?: string; statusCode?: number };
      expect(actionError.code).toBe("AI_PROVIDER_ERROR");
      expect(actionError.statusCode).toBe(502);
    }
  });
});
