/**
 * OpenAI adapter (personal API key — BYOK).
 *
 * Verified 2026-11-13 against platform.openai.com: Chat Completions is
 * served at `POST https://api.openai.com/v1/chat/completions`, authenticated
 * with `Authorization: Bearer <key>`; the text is `choices[0].message.content`
 * and usage is reported in `usage.prompt_tokens` / `completion_tokens`.
 * Requests are non-streaming, so an ambiguous timeout is never replayed by
 * the orchestrator.
 */

import { AI_OPENAI_BASE_URL } from "./config";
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
import { findLastUserMessageIndex, toImageDataUri } from "./multimodal";

interface OpenAiMessagePart {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}

function toOpenAiMessages(
  messages: AiGenerateInput["messages"],
  attachments: readonly AiImageAttachment[],
): Array<{ role: string; content: string | OpenAiMessagePart[] }> {
  const attachmentIndex = attachments.length > 0 ? findLastUserMessageIndex(messages) : -1;
  return messages.map((message, index) => {
    if (index !== attachmentIndex) {
      return { role: message.role, content: message.content };
    }
    const parts: OpenAiMessagePart[] = [{ type: "text", text: message.content }];
    for (const attachment of attachments) {
      parts.push({
        type: "image_url",
        image_url: { url: toImageDataUri(attachment.mimeType, attachment.base64) },
      });
    }
    return { role: message.role, content: parts };
  });
}

interface OpenAiErrorBody {
  code: string;
  type: string;
  status: number | null;
}

interface OpenAiResponse {
  id?: unknown;
  model?: unknown;
  choices?: Array<{
    message?: { content?: unknown };
    finish_reason?: unknown;
  }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
  };
}

const AUTH_CODES = new Set(["invalid_api_key", "invalid_organization", "account_deactivated"]);
const BILLING_CODES = new Set([
  "insufficient_quota",
  "billing_hard_limit_reached",
  "billing_not_active",
]);
const REQUEST_CODES = new Set([
  "model_not_found",
  "context_length_exceeded",
  "unsupported_value",
  "invalid_value",
  "missing_required_parameter",
]);

function parseErrorBody(text: string): OpenAiErrorBody {
  if (!text) return { code: "", type: "", status: null };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.error)) {
      return { code: "", type: "", status: null };
    }
    return {
      code: readString(parsed.error.code) ?? "",
      type: readString(parsed.error.type) ?? "",
      status: readNumber(parsed.error.status),
    };
  } catch {
    return { code: "", type: "", status: null };
  }
}

function mapOpenAiError(
  status: number,
  retryAfterSeconds: number | null,
  error: OpenAiErrorBody,
): AiProviderError {
  const options = { retryAfterSeconds };
  if (status === 401 || AUTH_CODES.has(error.code) || error.type === "authentication_error") {
    return new AiProviderError("AUTH_FAILED", "OpenAI rejected the API key", options);
  }
  if (status === 402 || BILLING_CODES.has(error.code)) {
    return new AiProviderError(
      "INSUFFICIENT_QUOTA",
      "The OpenAI account has no remaining credit or billing allowance",
      options,
    );
  }
  if (status === 403 || error.type === "permission_error") {
    return new AiProviderError(
      "PERMISSION_DENIED",
      "The OpenAI API key is not permitted to use this model",
      options,
    );
  }
  if (status === 429) {
    return new AiProviderError("RATE_LIMITED", "The OpenAI rate limit was reached", options);
  }
  if (status === 503) {
    return new AiProviderError("OVERLOADED", "OpenAI is temporarily overloaded", options);
  }
  if (status >= 500) {
    return new AiProviderError("UNAVAILABLE", "OpenAI is temporarily unavailable", options);
  }
  if (status === 404 || REQUEST_CODES.has(error.code)) {
    return new AiProviderError("INVALID_REQUEST", "OpenAI rejected the requested model or input");
  }
  return new AiProviderError("INVALID_REQUEST", `OpenAI rejected the request (${status})`);
}

function readUsage(usage: OpenAiResponse["usage"]): AiUsage {
  const inputTokens = readNumber(usage?.prompt_tokens);
  const outputTokens = readNumber(usage?.completion_tokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens:
      readNumber(usage?.total_tokens) ??
      (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
  };
}

export const openAiAdapter: AiAdapter = {
  slug: "openai",
  displayName: "OpenAI (your API key)",
  requiresOwnCredentials: true,
  async generateText(
    input: AiGenerateInput,
    credentials?: AiCredentials,
  ): Promise<AiGenerationResult> {
    if (!credentials?.apiKey) {
      throw new AiProviderError("AUTH_FAILED", "No personal API key is configured for OpenAI");
    }

    const { response, latencyMs } = await sendAiHttpRequest({
      url: `${AI_OPENAI_BASE_URL}/chat/completions`,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${credentials.apiKey}`,
      },
      body: {
        model: input.model,
        messages: toOpenAiMessages(input.messages, input.attachments ?? []),
        max_completion_tokens: input.maxOutputTokens,
      },
    });

    if (!response.ok) {
      const error = parseErrorBody(await readBoundedBody(response));
      throw mapOpenAiError(response.status, readRetryAfterSeconds(response), error);
    }

    const parsed = await readJsonResponse<OpenAiResponse>(response);
    const choice = parsed.choices?.[0];
    const text = typeof choice?.message?.content === "string" ? choice.message.content.trim() : "";
    if (!text) {
      throw new AiProviderError("MALFORMED", "The AI provider returned no usable text");
    }
    return {
      text,
      provider: "openai",
      model: input.model,
      usage: readUsage(parsed.usage),
      latencyMs,
      requestId: readRequestId(response, "x-request-id"),
      finishReason: readString(choice?.finish_reason),
    };
  },
};
