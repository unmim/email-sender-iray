import { describe, it, expect, vi, afterEach } from "vitest";

import { openAiAdapter } from "@/lib/ai/openai";
import { AiProviderError } from "@/lib/ai/types";
import { AI_GENERATION_TIMEOUT_MS } from "@/lib/ai/config";
import { fakeOpenAiApiKey } from "../../../helpers/fake-keys";

const MODEL = "gpt-6-luna";
const API_KEY = fakeOpenAiApiKey("openai");

function input(maxOutputTokens = 55) {
  return {
    model: MODEL,
    messages: [
      { role: "system" as const, content: "system prompt" },
      { role: "user" as const, content: "user prompt" },
    ],
    maxOutputTokens,
  };
}

function stubFetch(handler: () => Promise<Response>): void {
  vi.stubGlobal("fetch", vi.fn(handler) as unknown as typeof fetch);
}

function okResponse(payload: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers });
}

function errorResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

describe("openAiAdapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("exposes the BYOK slug and requires credentials", () => {
    expect(openAiAdapter.slug).toBe("openai");
    expect(openAiAdapter.requiresOwnCredentials).toBe(true);
  });

  it("rejects a request without credentials as AUTH_FAILED", async () => {
    await expect(openAiAdapter.generateText(input())).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });
  });

  it("posts to chat completions with a bearer token and normalizes the response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse(
        {
          id: "chatcmpl_abc",
          choices: [{ message: { content: "Subject: hi\n\nbody" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240 },
        },
        { "x-request-id": "req_123" },
      ),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await openAiAdapter.generateText(input(), { apiKey: API_KEY });

    expect(result).toMatchObject({
      text: "Subject: hi\n\nbody",
      provider: "openai",
      model: MODEL,
      requestId: "req_123",
      finishReason: "stop",
      usage: { inputTokens: 200, outputTokens: 40, totalTokens: 240 },
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);

    const payload = JSON.parse(String(init.body)) as {
      model: string;
      messages: { role: string; content: string }[];
      max_completion_tokens: number;
    };
    expect(payload.model).toBe(MODEL);
    expect(payload.messages).toEqual([
      { role: "system", content: "system prompt" },
      { role: "user", content: "user prompt" },
    ]);
    expect(payload.max_completion_tokens).toBe(55);
  });

  it("attaches images to the final user message as inline image parts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: "Subject: hi\n\nbody" }, finish_reason: "stop" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await openAiAdapter.generateText(
      {
        ...input(),
        attachments: [
          {
            id: "att_001",
            mimeType: "image/png",
            byteSize: 3,
            base64: "QUJD",
            allowedProviders: ["openai"],
          },
        ],
      },
      { apiKey: API_KEY },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      messages: { role: string; content: unknown }[];
    };
    expect(payload.messages[0]).toEqual({ role: "system", content: "system prompt" });
    expect(payload.messages[1]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "user prompt" },
        { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
      ],
    });
  });

  it("keeps the request text-only when no attachment is supplied", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        okResponse({ choices: [{ message: { content: "Subject: hi\n\nbody" } }] }),
      );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await openAiAdapter.generateText(input(), { apiKey: API_KEY });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      messages: { role: string; content: unknown }[];
    };
    expect(payload.messages[1]).toEqual({ role: "user", content: "user prompt" });
  });

  it.each([
    [401, { error: { code: "invalid_api_key" } }, "AUTH_FAILED"],
    [402, { error: { code: "insufficient_quota" } }, "INSUFFICIENT_QUOTA"],
    [403, { error: { type: "permission_error" } }, "PERMISSION_DENIED"],
    [404, { error: { code: "model_not_found" } }, "INVALID_REQUEST"],
    [400, { error: { code: "context_length_exceeded" } }, "INVALID_REQUEST"],
    [429, { error: { code: "rate_limit_exceeded" } }, "RATE_LIMITED"],
    [503, {}, "OVERLOADED"],
    [500, {}, "UNAVAILABLE"],
  ] as const)("maps HTTP %i to %s", async (status, body, expectedCode) => {
    stubFetch(async () => errorResponse(status, body));

    await expect(openAiAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject({
      code: expectedCode,
    });
  });

  it("maps an authentication_error body on any status to AUTH_FAILED", async () => {
    stubFetch(async () => errorResponse(400, { error: { type: "authentication_error" } }));

    await expect(openAiAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });
  });

  it("surfaces a Retry-After header on a rate-limit error", async () => {
    stubFetch(async () => errorResponse(429, {}, { "retry-after": "8" }));

    try {
      await openAiAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected RATE_LIMITED");
    } catch (error) {
      expect((error as AiProviderError).retryAfterSeconds).toBe(8);
    }
  });

  it("never exposes the API key in a thrown provider error", async () => {
    stubFetch(async () => errorResponse(401, { error: { code: "invalid_api_key" } }));

    try {
      await openAiAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected AUTH_FAILED");
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(API_KEY);
    }
  });

  it("maps network failures to NETWORK", async () => {
    stubFetch(async () => {
      throw new Error("ECONNRESET");
    });

    await expect(openAiAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject({
      code: "NETWORK",
    });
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

    const pending = openAiAdapter.generateText(input(), { apiKey: API_KEY });
    const expectation = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(AI_GENERATION_TIMEOUT_MS + 1);
    await expectation;
  });

  it("maps invalid JSON to MALFORMED", async () => {
    stubFetch(async () => new Response("not-json", { status: 200 }));

    await expect(openAiAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject({
      code: "MALFORMED",
    });
  });

  it("rejects a response with no usable text", async () => {
    stubFetch(async () => okResponse({ choices: [{ message: { content: "  " } }] }));

    await expect(openAiAdapter.generateText(input(), { apiKey: API_KEY })).rejects.toMatchObject({
      code: "MALFORMED",
    });
  });
});
