import { describe, it, expect, vi, afterEach } from "vitest";

import { googleGeminiAdapter } from "@/lib/ai/google-gemini";
import { AiProviderError } from "@/lib/ai/types";
import { AI_GENERATION_TIMEOUT_MS } from "@/lib/ai/config";
import { fakeGoogleApiKey } from "../../../helpers/fake-keys";

const MODEL = "gemini-3.5-flash-lite";
const API_KEY = fakeGoogleApiKey("gemini");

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

function okResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200 });
}

describe("googleGeminiAdapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("exposes the BYOK slug and requires credentials", () => {
    expect(googleGeminiAdapter.slug).toBe("google-gemini");
    expect(googleGeminiAdapter.requiresOwnCredentials).toBe(true);
  });

  it("rejects a request without credentials as AUTH_FAILED", async () => {
    await expect(googleGeminiAdapter.generateText(input())).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });
  });

  it("posts to generateContent with the key in a header and returns joined part text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        responseId: "resp_abc",
        candidates: [
          {
            content: { parts: [{ text: "Subject: hi\n\n" }, { text: "body" }] },
            finishReason: "STOP",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });

    expect(result).toMatchObject({
      text: "Subject: hi\n\nbody",
      provider: "google-gemini",
      model: MODEL,
      requestId: "resp_abc",
      finishReason: "STOP",
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    );
    expect(url).not.toContain(API_KEY);
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe(API_KEY);

    const payload = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: { text: string }[] };
      contents: { role: string; parts: { text: string }[] }[];
      generationConfig: { maxOutputTokens: number };
    };
    expect(payload.systemInstruction.parts[0]?.text).toBe("system prompt");
    expect(payload.contents).toEqual([{ role: "user", parts: [{ text: "user prompt" }] }]);
    expect(payload.generationConfig.maxOutputTokens).toBe(55);
  });

  it("attaches images to the final user turn as inline data parts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        candidates: [{ content: { parts: [{ text: "Subject: hi\n\nbody" }] } }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await googleGeminiAdapter.generateText(
      {
        ...input(),
        attachments: [
          {
            id: "att_001",
            mimeType: "image/png",
            byteSize: 3,
            base64: "QUJD",
            allowedProviders: ["google-gemini"],
          },
        ],
      },
      { apiKey: API_KEY },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      contents: { role: string; parts: { text?: string; inline_data?: unknown }[] }[];
    };
    expect(payload.contents).toEqual([
      {
        role: "user",
        parts: [{ text: "user prompt" }, { inline_data: { mime_type: "image/png", data: "QUJD" } }],
      },
    ]);
  });

  it("keeps the request text-only when no attachment is supplied", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        okResponse({ candidates: [{ content: { parts: [{ text: "Subject: hi" }] } }] }),
      );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as {
      contents: { role: string; parts: { text?: string }[] }[];
    };
    expect(payload.contents).toEqual([{ role: "user", parts: [{ text: "user prompt" }] }]);
  });

  it("reports token usage from usageMetadata", async () => {
    stubFetch(async () =>
      okResponse({
        candidates: [{ content: { parts: [{ text: "Subject: hi\n\nbody" }] } }],
        usageMetadata: {
          promptTokenCount: 120,
          candidatesTokenCount: 30,
          totalTokenCount: 150,
        },
      }),
    );

    const result = await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });

    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 30, totalTokens: 150 });
  });

  it.each([
    [401, "AUTH_FAILED"],
    [403, "PERMISSION_DENIED"],
    [404, "INVALID_REQUEST"],
    [429, "RATE_LIMITED"],
    [503, "OVERLOADED"],
    [500, "UNAVAILABLE"],
    [502, "UNAVAILABLE"],
  ] as const)("maps HTTP %i to %s", async (status, expectedCode) => {
    stubFetch(async () => new Response("{}", { status }));

    await expect(
      googleGeminiAdapter.generateText(input(), { apiKey: API_KEY }),
    ).rejects.toMatchObject({ code: expectedCode });
  });

  it("surfaces a Retry-After header on a rate-limit error", async () => {
    stubFetch(async () => new Response("{}", { status: 429, headers: { "retry-after": "12" } }));

    try {
      await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected RATE_LIMITED");
    } catch (error) {
      expect((error as AiProviderError).retryAfterSeconds).toBe(12);
    }
  });

  it("maps a 400 with Google's invalid-key error body to AUTH_FAILED", async () => {
    stubFetch(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: "API key not valid. Please pass a valid API key.",
              status: "INVALID_ARGUMENT",
            },
          }),
          { status: 400 },
        ),
    );

    try {
      await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected AUTH_FAILED");
    } catch (error) {
      const providerError = error as AiProviderError;
      expect(providerError.code).toBe("AUTH_FAILED");
      expect(providerError.message).not.toContain(API_KEY);
      expect(providerError.message).toContain("Settings");
    }
  });

  it("keeps a generic 400 as INVALID_REQUEST when the body does not name the key", async () => {
    stubFetch(
      async () =>
        new Response(JSON.stringify({ error: { message: "Invalid value at contents[0]" } }), {
          status: 400,
        }),
    );

    await expect(
      googleGeminiAdapter.generateText(input(), { apiKey: API_KEY }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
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

    const pending = googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });
    const expectation = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(AI_GENERATION_TIMEOUT_MS + 1);
    await expectation;
  });

  it("never exposes the API key in any thrown provider error", async () => {
    const secret = fakeGoogleApiKey("byok-secret");
    stubFetch(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key." } }),
          { status: 400 },
        ),
    );

    try {
      await googleGeminiAdapter.generateText(input(), { apiKey: secret });
      expect.unreachable("expected AUTH_FAILED");
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(secret);
    }
  });

  it("maps network failures to NETWORK", async () => {
    stubFetch(async () => {
      throw new Error("ECONNRESET");
    });

    try {
      await googleGeminiAdapter.generateText(input(), { apiKey: API_KEY });
      expect.unreachable("expected NETWORK");
    } catch (error) {
      expect(error).toBeInstanceOf(AiProviderError);
      expect((error as AiProviderError).code).toBe("NETWORK");
    }
  });

  it("maps invalid JSON to MALFORMED", async () => {
    stubFetch(async () => new Response("not-json", { status: 200 }));

    await expect(
      googleGeminiAdapter.generateText(input(), { apiKey: API_KEY }),
    ).rejects.toMatchObject({ code: "MALFORMED" });
  });

  it("rejects a response with no usable text", async () => {
    stubFetch(async () => okResponse({ candidates: [] }));

    await expect(
      googleGeminiAdapter.generateText(input(), { apiKey: API_KEY }),
    ).rejects.toMatchObject({ code: "MALFORMED" });
  });
});
