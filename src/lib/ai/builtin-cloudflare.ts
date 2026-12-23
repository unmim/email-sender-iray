/**
 * Built-in Cloudflare Workers AI adapter.
 *
 * Uses the native `AI` Worker binding. The binding is read lazily at call
 * time and the request is bounded by a timeout race. This provider is
 * operator-funded — callers must enforce the global and per-org daily quotas
 * before invoking it (see ./generation.ts and ./quota.ts).
 */

import { AI_GENERATION_TIMEOUT_MS } from "./config";
import {
  AiProviderError,
  EMPTY_AI_USAGE,
  type AiAdapter,
  type AiBinding,
  type AiChatMessage,
  type AiGenerationResult,
  type AiGenerateInput,
} from "./types";
import type { AiImageAttachment } from "@/lib/attachments/types";
import { findLastUserMessageIndex, toImageDataUri } from "./multimodal";

interface BuiltinContentPart {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}

interface BuiltinMessage {
  role: string;
  content: string | BuiltinContentPart[];
}

async function readBinding(): Promise<AiBinding> {
  try {
    const { env } = await import("cloudflare:workers");
    if (!env.AI) {
      throw new AiProviderError("BINDING_MISSING", "The Cloudflare AI binding is unavailable");
    }
    return env.AI as AiBinding;
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError("BINDING_MISSING", "The Cloudflare AI binding is unavailable");
  }
}

function runWithTimeout(promise: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiProviderError("TIMEOUT")), AI_GENERATION_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Builds the binding payload.
 *
 * Cloudflare's multimodal message format (documented for the Workers AI
 * REST/binding schema) puts image parts inside `messages[].content[]` as
 * `{ type: "image_url", image_url: { url: "data:<mime>;base64,<data>" } }`.
 */
function toBuiltinMessages(
  messages: AiChatMessage[],
  attachments: readonly AiImageAttachment[],
): BuiltinMessage[] {
  const attachmentIndex = attachments.length > 0 ? findLastUserMessageIndex(messages) : -1;
  return messages.map((message, index) => {
    if (index !== attachmentIndex) {
      return { role: message.role, content: message.content };
    }
    const parts: BuiltinContentPart[] = [{ type: "text", text: message.content }];
    for (const attachment of attachments) {
      parts.push({
        type: "image_url",
        image_url: { url: toImageDataUri(attachment.mimeType, attachment.base64) },
      });
    }
    return { role: message.role, content: parts };
  });
}

function extractText(result: unknown): string {
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    if (typeof record.response === "string" && record.response.trim()) {
      return record.response;
    }
    const choices = record.choices;
    if (Array.isArray(choices)) {
      const first = choices[0] as { message?: { content?: unknown } } | undefined;
      if (typeof first?.message?.content === "string" && first.message.content.trim()) {
        return first.message.content;
      }
    }
  }
  throw new AiProviderError("MALFORMED", "The model returned an unexpected response shape");
}

export const builtinCloudflareAdapter: AiAdapter = {
  slug: "builtin",
  displayName: "ESIray built-in (Cloudflare Workers AI)",
  requiresOwnCredentials: false,
  async generateText(input: AiGenerateInput): Promise<AiGenerationResult> {
    const binding = await readBinding();
    const startedAt = Date.now();
    let result: unknown;
    try {
      result = await runWithTimeout(
        binding.run(input.model, {
          messages: toBuiltinMessages(input.messages, input.attachments ?? []),
          max_tokens: input.maxOutputTokens,
        }),
      );
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("UNAVAILABLE", "The built-in AI provider is currently unavailable");
    }
    return {
      text: extractText(result),
      provider: "builtin",
      model: input.model,
      usage: EMPTY_AI_USAGE,
      latencyMs: Date.now() - startedAt,
      requestId: null,
      finishReason: null,
    };
  },
};
