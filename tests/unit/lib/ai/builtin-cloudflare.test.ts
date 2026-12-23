import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { builtinCloudflareAdapter } from "@/lib/ai/builtin-cloudflare";
import { AiProviderError } from "@/lib/ai/types";
import { AI_GENERATION_TIMEOUT_MS } from "@/lib/ai/config";

type RunFn = (model: string, input: Record<string, unknown>) => Promise<unknown>;

const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

async function installBinding(run: RunFn | undefined): Promise<void> {
  const cloudflare = (await import("cloudflare:workers")) as unknown as { env: { AI?: unknown } };
  cloudflare.env.AI = run ? { run } : undefined;
}

function input(overrides: Partial<{ maxOutputTokens: number }> = {}) {
  return {
    model: BUILTIN_MODEL,
    messages: [
      { role: "system" as const, content: "system" },
      { role: "user" as const, content: "user" },
    ],
    maxOutputTokens: overrides.maxOutputTokens ?? 100,
  };
}

describe("builtinCloudflareAdapter", () => {
  afterEach(async () => {
    await installBinding(undefined);
    vi.useRealTimers();
  });

  it("exposes the built-in slug and does not require own credentials", () => {
    expect(builtinCloudflareAdapter.slug).toBe("builtin");
    expect(builtinCloudflareAdapter.requiresOwnCredentials).toBe(false);
  });

  it("returns normalized text and provider metadata from the binding response", async () => {
    await installBinding(vi.fn().mockResolvedValue({ response: "Subject: hello\n\nbody" }));

    const result = await builtinCloudflareAdapter.generateText(input());

    expect(result.text).toBe("Subject: hello\n\nbody");
    expect(result.provider).toBe("builtin");
    expect(result.model).toBe(BUILTIN_MODEL);
    expect(result.requestId).toBeNull();
    expect(result.usage).toEqual({ inputTokens: null, outputTokens: null, totalTokens: null });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("passes the model id, chat messages, and token cap to the binding", async () => {
    const run = vi.fn().mockResolvedValue({ response: "ok" });
    await installBinding(run);

    await builtinCloudflareAdapter.generateText(input({ maxOutputTokens: 77 }));

    const [model, payload] = run.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(model).toBe(BUILTIN_MODEL);
    expect(payload).toEqual({
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "user" },
      ],
      max_tokens: 77,
    });
  });

  it("attaches images to the final user message as inline image parts", async () => {
    const run = vi.fn().mockResolvedValue({ response: "ok" });
    await installBinding(run);

    await builtinCloudflareAdapter.generateText({
      ...input(),
      attachments: [
        {
          id: "att_001",
          mimeType: "image/png",
          byteSize: 3,
          base64: "QUJD",
          allowedProviders: ["builtin"],
        },
      ],
    });

    const [, payload] = run.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(payload.messages).toEqual([
      { role: "system", content: "system" },
      {
        role: "user",
        content: [
          { type: "text", text: "user" },
          { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
        ],
      },
    ]);
  });

  it("accepts a chat-completions shaped response", async () => {
    await installBinding(
      vi.fn().mockResolvedValue({ choices: [{ message: { content: "Subject: hi\n\nbody" } }] }),
    );

    const result = await builtinCloudflareAdapter.generateText(input());

    expect(result.text).toBe("Subject: hi\n\nbody");
  });

  it("throws BINDING_MISSING when the AI binding is not configured", async () => {
    await installBinding(undefined);

    await expect(builtinCloudflareAdapter.generateText(input())).rejects.toMatchObject({
      code: "BINDING_MISSING",
      name: "AiProviderError",
    });
  });

  it("maps unexpected binding failures to UNAVAILABLE", async () => {
    await installBinding(vi.fn().mockRejectedValue(new Error("inference crashed")));

    await expect(builtinCloudflareAdapter.generateText(input())).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
  });

  it("maps an unexpected response shape to MALFORMED", async () => {
    await installBinding(vi.fn().mockResolvedValue({ result: { text: "nope" } }));

    try {
      await builtinCloudflareAdapter.generateText(input());
      expect.unreachable("expected MALFORMED");
    } catch (error) {
      expect(error).toBeInstanceOf(AiProviderError);
      expect((error as AiProviderError).code).toBe("MALFORMED");
    }
  });

  it("times out a stalled generation within the configured window", async () => {
    vi.useFakeTimers();
    await installBinding(
      vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            setTimeout(resolve, AI_GENERATION_TIMEOUT_MS + 60_000);
          }),
      ),
    );

    const pending = builtinCloudflareAdapter.generateText(input());
    const expectation = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(AI_GENERATION_TIMEOUT_MS + 1);
    await expectation;
  });
});
