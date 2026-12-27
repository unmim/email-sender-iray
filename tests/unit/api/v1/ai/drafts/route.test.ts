import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeStripeSecretKey } from "../../../../../helpers/fake-keys";

vi.mock("@/lib/api-keys", () => ({
  verifyApiKey: vi.fn(),
  requireScope: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/ai/draft-service", () => ({
  generateAiDraftService: vi.fn(),
}));

vi.mock("@/lib/api/audit", () => ({
  recordApiAudit: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
}));

import { POST } from "@/app/api/v1/ai/drafts/route";
import { requireScope, verifyApiKey } from "@/lib/api-keys";
import { checkRateLimit } from "@/lib/rate-limit";
import { generateAiDraftService } from "@/lib/ai/draft-service";
import { recordApiAudit } from "@/lib/api/audit";
import { processMessage } from "@/lib/send-engine";
import { AuthenticationError, AuthorizationError, DomainError } from "@/domain/errors";

const mockedVerifyApiKey = vi.mocked(verifyApiKey);
const mockedRequireScope = vi.mocked(requireScope);
const mockedCheckRateLimit = vi.mocked(checkRateLimit);
const mockedGenerate = vi.mocked(generateAiDraftService);
const mockedAudit = vi.mocked(recordApiAudit);
const mockedProcessMessage = vi.mocked(processMessage);

const VERIFIED_KEY = {
  apiKeyId: "ak_test_001",
  organizationId: "org_test_001",
  scopes: ["ai:draft"],
};

function buildRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/ai/drafts", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${fakeStripeSecretKey("v1")}`,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function validBody(): Record<string, unknown> {
  return {
    profile_id: "rp_test_001",
    mode: "compose",
    context_fields: ["purpose", "tone"],
    instruction: "Draft a concise welcome note",
  };
}

describe("POST /api/v1/ai/drafts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyApiKey.mockResolvedValue(VERIFIED_KEY);
    mockedRequireScope.mockImplementation((key, scope) => {
      if (!key.scopes.includes(scope)) {
        throw new AuthorizationError(`API key missing required scope: "${scope}"`);
      }
    });
    mockedCheckRateLimit.mockResolvedValue({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
    mockedGenerate.mockResolvedValue({
      subject: "Welcome",
      body: "Hello from ESIray",
      provider: "builtin",
      providerDisplayName: "ESIray built-in",
      model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
      fallbackUsed: false,
      attachmentCount: 0,
      auditMetadata: { mode: "compose", contextFields: ["purpose", "tone"] },
    });
    mockedAudit.mockResolvedValue(undefined);
  });

  it("returns a structured draft without sending it", async () => {
    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      draft: { subject: "Welcome", body: "Hello from ESIray" },
      provider: "builtin",
      provider_display_name: "ESIray built-in",
      model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
      fallback_used: false,
      attachment_count: 0,
    });
    expect(mockedGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_test_001",
        profileId: "rp_test_001",
        confirmed: true,
      }),
    );
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("returns 401 when the API key is missing or invalid", async () => {
    mockedVerifyApiKey.mockRejectedValue(new AuthenticationError("Invalid API key"));

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "Invalid or revoked API key",
      code: "AUTHENTICATION_ERROR",
    });
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("returns 403 when the key lacks the ai:draft scope", async () => {
    mockedVerifyApiKey.mockResolvedValue({ ...VERIFIED_KEY, scopes: ["send"] });

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "FORBIDDEN" });
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects unsupported request fields before generation", async () => {
    const response = await POST(buildRequest({ ...validBody(), is_test: true }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Unsupported field: is_test",
      code: "VALIDATION_ERROR",
    });
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects an oversized request body before generation", async () => {
    const response = await POST(
      buildRequest({ ...validBody(), existing_body: "x".repeat(1_100_000) }),
    );

    expect(response.status).toBe(413);
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("returns the standard rate-limit response without generation", async () => {
    mockedCheckRateLimit.mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("returns a safe quota error", async () => {
    mockedGenerate.mockRejectedValue(
      new DomainError("Daily AI quota exhausted", "AI_QUOTA_EXCEEDED", 429),
    );

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      error: "Daily AI quota exhausted",
      code: "AI_QUOTA_EXCEEDED",
    });
  });

  it("returns a safe provider error without exposing internals", async () => {
    mockedGenerate.mockRejectedValue(
      new DomainError("The AI provider failed", "AI_PROVIDER_ERROR", 502),
    );

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "The AI provider failed",
      code: "AI_PROVIDER_ERROR",
    });
  });

  it("rejects duplicate context fields because the contract requires unique items", async () => {
    const response = await POST(
      buildRequest({ ...validBody(), context_fields: ["purpose", "purpose"] }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "'context_fields' must not contain duplicate entries",
      code: "VALIDATION_ERROR",
    });
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("rejects duplicate attachment ids because the contract requires unique items", async () => {
    const response = await POST(
      buildRequest({ ...validBody(), attachment_ids: ["att_1", "att_1"] }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "'attachment_ids' must not contain duplicate entries",
      code: "VALIDATION_ERROR",
    });
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records metadata-only audit information after generation", async () => {
    await POST(buildRequest(validBody()));

    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_test_001",
        apiKeyId: "ak_test_001",
        action: "ai.draft_generated",
        targetId: "rp_test_001",
        metadata: { mode: "compose", contextFields: ["purpose", "tone"] },
      }),
    );
  });
});
