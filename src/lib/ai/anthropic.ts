/**
 * Anthropic Claude adapter (personal API key — BYOK).
 *
 * Verified 2026-11-13 against platform.claude.com: `POST
 * https://api.anthropic.com/v1/messages` with `x-api-key` and
 * `anthropic-version: 2026-10-21`; the text is the concatenation of the
 * `type: "text"` blocks in `content`, and usage is reported as
 * `usage.input_tokens` / `output_tokens`. Errors carry a machine code in
 * `error.type` (authentication_error, billing_error, permission_error,
 * rate_limit_error, overloaded_error, timeout_error, api_error,
 * invalid_request_error, not_found_error).
 */

import { AI_ANTHROPIC_BASE_URL, AI_ANTHROPIC_VERSION } from "./config";
import {
  isRecord,
  readBoundedBody,
  readJsonResponse,
  readNumber,
  readRequestId,
  readRetryAfterSeconds,
  readString,
  sendAiHttpRequest,
} from "./http";
import {
  AiProviderError,
  type AiAdapter,
  type AiCredentials,
  type AiGenerationResult,
  type AiGenerateInput,
  type AiUsage,
} from "./types";
import type { AiImageAttachment } from "@/lib/attachments/types";
import { findLastUserMessageIndex } from "./multimodal";

interface AnthropicContentBlock {
  type: "text" | "image";
  text?: string;
  source?: { type: "base64"; media_type: string; data: string };
}

function toAnthropicMessages(
  messages: AiGenerateInput["messages"],
  attachments: readonly AiImageAttachment[],
): Array<{ role: "user" | "assistant"; content: string | AnthropicContentBlock[] }> {
  const conversation = messages.filter((message) => message.role !== "system");
  const attachmentIndex = attachments.length > 0 ? findLastUserMessageIndex(conversation) : -1;
  return conversation.map((message, index) => {
    const role = message.role === "assistant" ? ("assistant" as const) : ("user" as const);
    if (index !== attachmentIndex) {
      return { role, content: message.content };
    }
    const blocks: AnthropicContentBlock[] = [];
    for (const attachment of attachments) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: attachment.mimeType, data: attachment.base64 },
      });
    }
    blocks.push({ type: "text", text: message.content });
    return { role, content: blocks };
  });
}

interface AnthropicErrorBody {
  type: string;
  status: number | null;
}

interface AnthropicResponse {
  id?: unknown;
  model?: unknown;
  content?: Array<{ type?: unknown; text?: unknown }>;
  stop_reason?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
}

function parseErrorBody(text: string): AnthropicErrorBody {
  if (!text) return { type: "", status: null };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.error)) {
      return { type: "", status: null };
    }
    return {
      type: readString(parsed.error.type) ?? "",
      status: readNumber(parsed.error.status),
    };
  } catch {
    return { type: "", status: null };
  }
}

function mapAnthropicError(
  status: number,
  retryAfterSeconds: number | null,
  error: AnthropicErrorBody,
): AiProviderError {
  const options = { retryAfterSeconds };
  switch (error.type) {
    case "authentication_error":
      return new AiProviderError("AUTH_FAILED", "Anthropic rejected the API key", options);
    case "billing_error":
      return new AiProviderError(
        "INSUFFICIENT_QUOTA",
        "The Anthropic account has no remaining credit or billing allowance",
        options,
      );
    case "permission_error":
      return new AiProviderError(
        "PERMISSION_DENIED",
        "The Anthropic API key is not permitted to use this model",
        options,
      );
    case "rate_limit_error":
      return new AiProviderError("RATE_LIMITED", "The Anthropic rate limit was reached", options);
    case "overloaded_error":
      return new AiProviderError("OVERLOADED", "Anthropic is temporarily overloaded", options);
    case "timeout_error":
      return new AiProviderError(
        "TIMEOUT",
        "Anthropic reported a timeout. The request may or may not have completed upstream.",
        options,
      );
    case "api_error":
      return new AiProviderError("UNAVAILABLE", "Anthropic is temporarily unavailable", options);
    case "invalid_request_error":
    case "not_found_error":
      return new AiProviderError(
        "INVALID_REQUEST",
        "Anthropic rejected the requested model or input",
      );
    default:
      break;
  }
  if (status === 401) {
    return new AiProviderError("AUTH_FAILED", "Anthropic rejected the API key", options);
  }
  if (status === 403) {
    return new AiProviderError(
      "PERMISSION_DENIED",
      "The Anthropic API key is not permitted to use this model",
      options,
    );
  }
  if (status === 429) {
    return new AiProviderError("RATE_LIMITED", "The Anthropic rate limit was reached", options);
  }
  if (status === 529 || status === 503) {
    return new AiProviderError("OVERLOADED", "Anthropic is temporarily overloaded", options);
  }
  if (status >= 500) {
    return new AiProviderError("UNAVAILABLE", "Anthropic is temporarily unavailable", options);
  }
  return new AiProviderError("INVALID_REQUEST", `Anthropic rejected the request (${status})`);
}

function readUsage(usage: AnthropicResponse["usage"]): AiUsage {
  const inputTokens = readNumber(usage?.input_tokens);
  const outputTokens = readNumber(usage?.output_tokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null,
  };
}

export const anthropicAdapter: AiAdapter = {
  slug: "anthropic",
  displayName: "Anthropic Claude (your API key)",
  requiresOwnCredentials: true,
  async generateText(
    input: AiGenerateInput,
    credentials?: AiCredentials,
  ): Promise<AiGenerationResult> {
    if (!credentials?.apiKey) {
      throw new AiProviderError("AUTH_FAILED", "No personal API key is configured for Anthropic");
    }
    const system = input.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    const messages = toAnthropicMessages(input.messages, input.attachments ?? []);

    const { response, latencyMs } = await sendAiHttpRequest({
      url: `${AI_ANTHROPIC_BASE_URL}/messages`,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": credentials.apiKey,
        "anthropic-version": AI_ANTHROPIC_VERSION,
      },
      body: {
        model: input.model,
        max_tokens: input.maxOutputTokens,
        ...(system ? { system } : {}),
        messages,
      },
    });

    if (!response.ok) {
      const error = parseErrorBody(await readBoundedBody(response));
      throw mapAnthropicError(response.status, readRetryAfterSeconds(response), error);
    }

    const parsed = await readJsonResponse<AnthropicResponse>(response);
    const text = (parsed.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join("")
      .trim();
    if (!text) {
      throw new AiProviderError("MALFORMED", "The AI provider returned no usable text");
    }
    return {
      text,
      provider: "anthropic",
      model: input.model,
      usage: readUsage(parsed.usage),
      latencyMs,
      requestId: readString(parsed.id) ?? readRequestId(response, "request-id"),
      finishReason: readString(parsed.stop_reason),
    };
  },
};
