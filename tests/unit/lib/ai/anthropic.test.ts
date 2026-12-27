import { describe, it, expect, vi, afterEach } from "vitest";

import { anthropicAdapter } from "@/lib/ai/anthropic";
import { AiProviderError } from "@/lib/ai/types";
import { AI_ANTHROPIC_VERSION, AI_GENERATION_TIMEOUT_MS } from "@/lib/ai/config";
import { fakeAnthropicApiKey } from "../../../helpers/fake-keys";

const MODEL = "claude-haiku-5-5";
const API_KEY = fakeAnthropicApiKey("anthropic");

function input(maxOutputTokens = 55) {
  return {
    model: MODEL,
    messages: [
      { role: "system" as const, content: "system prompt" },
      { role: "user" as const, content: "user prompt" },
      { role: "assistant" as const, content: "earlier reply" },
      { role: "user" as const, content: "follow up" },
    ],
    maxOutputTokens,
  };
}

function stubFetch(handler: () => Promise<Response>): void {
  vi.stubGlobal("fetch", vi.fn(handler) as unknown as typeof fetch);
}

function okResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200 });
}

function errorResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

describe("anthropicAdapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("exposes the BYOK slug and requires credentials", () => {
    expect(anthropicAdapter.slug).toBe("anthropic");
    expect(anthropicAdapter.requiresOwnCredentials).toBe(true);
  });

  it("rejects a request without credentials as AUTH_FAILED", async () => {
    await expect(anthropicAdapter.generateText(input())).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });
  });

  it("posts the system prompt separately and joins text blocks", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        id: "msg_abc",
        content: [
          { type: "text", text: "Subject: hi\n\n" },
          { type: "thinking", thinking: "irrelevant" },
          { type: "text", text: "body" },
        ],
        stop_reason: "end_turn",
        usage: { input_tokens: 300, output_tokens: 60 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await anthropicAdapter.generateText(input(), { apiKey: API_KEY });

    expect(result).toMatchObject({
      text: "Subject: hi\n\nbody",
      provider: "anthropic",
      model: MODEL,
      requestId: "msg_abc",
      finishReason: "end_turn",
      usage: { inputTokens: 300, outputTokens: 60, totalTokens: 360 },
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(API_KEY);
    expect(headers["anthropic-version"]).toBe(AI_ANTHROPIC_VERSION);
    expect(headers.Authorization).toBeUndefined();

    const payload = JSON.parse(String(init.body)) as {
      model: string;
      max_tokens: number;
      system: string;
      messages: { role: string; content: string }[];
    };
    expect(payload.model).toBe(MODEL);
    expect(payload.max_tokens).toBe(55);
    expect(payload.system).toBe("system prompt");
    expect(payload.messages).toEqual([
      { role: "user", content: "user prompt" },
      { role: "assistant", content: "earlier reply" },
      { role: "user", content: "follow up" },
    ]);
  });

  it("attaches images to the final user message as base64 source blocks", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: "text", text: "Subject: hi\n\nbody" }],
        stop_reason: "end_turn",
      }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await anthropicAdapter.generateText(
      {
        ...input(),
        attachments: [
          {
            id: "att_001",
            mimeType: "image/png",
            byteSize: 3,
            base64: "QUJD",
            allowedProviders: ["anthropic"],
          },
        ],
      },
      { apiKey: API_KEY },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      messages: { role: string; content: unknown }[];
    };
    expect(payload.messages[0]).toEqual({ role: "user", content: "user prompt" });
    expect(payload.messages[2]).toEqual({
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "QUJD" },
        },
        { type: "text", text: "follow up" },
      ],
    });
  });

  it("keeps the request text-only when no attachment is supplied", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ content: [{ type: "text", text: "Subject: hi\n\nbody" }] }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await anthropicAdapter.generateText(input(), { apiKey: API_KEY });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      messages: { role: string; content: unknown }[];
    };
    expect(payload.messages[2]).toEqual({ role: "user", content: "follow up" });
  });

  it.each([
    [401, { error: { type: "authentication_error" } }, "AUTH_FAILED"],
    [402, { error: { type: "billing_error" } }, "INSUFFICIENT_QUOTA"],
    [403, { error: { type: "permission_error" } }, "PERMISSION_DENIED"],
    [404, { error: { type: "not_found_error" } }, "INVALID_REQUEST"],
    [400, { error: { type: "invalid_request_error" } }, "INVALID_REQUEST"],
    [429, { error: { type: "rate_limit_error" } }, "RATE_LIMITED"],
    [529, { error: { type: "overloaded_error" } }, "OVERLOADED"],
    [500, { error: { type: "api_error" } }, "UNAVAILABLE"],
    [408, { error: { type: "timeout_error" } }, "TIMEOUT"],
  ] as const)("maps HTTP %i (%s) to the expected failure", async (status, body, expectedCode) => {
    stubFetch(async () => errorResponse(status, body));

    await expect(anthropicAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject(
      { code: expectedCode },
    );
  });

  it("surfaces a Retry-After header on a rate-limit error", async () => {
    stubFetch(async () => errorResponse(429, {}, { "retry-after": "30" }));

    try {
      await anthropicAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected RATE_LIMITED");
    } catch (error) {
      expect((error as AiProviderError).retryAfterSeconds).toBe(30);
    }
  });

  it("never exposes the API key in a thrown provider error", async () => {
    stubFetch(async () => errorResponse(401, { error: { type: "authentication_error" } }));

    try {
      await anthropicAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected AUTH_FAILED");
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(API_KEY);
    }
  });

  it("maps network failures to NETWORK", async () => {
    stubFetch(async () => {
      throw new Error("ECONNRESET");
    });

    await expect(anthropicAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject(
      {
        code: "NETWORK",
      },
    );
  });

  it("times out a stalled provider response within the configured window", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted", "AbortError"));
            });
          }),
      ) as unknown as typeof fetch,
    );

    const pending = anthropicAdapter.generateText(input(), { apiKey: API_KEY });
    const expectation = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(AI_GENERATION_TIMEOUT_MS + 1);
    await expectation;
  });

  it("rejects a response with no usable text block", async () => {
    stubFetch(async () =>
      okResponse({ content: [{ type: "thinking", thinking: "only thoughts" }] }),
    );

    await expect(anthropicAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject(
      {
        code: "MALFORMED",
      },
    );
  });
});
