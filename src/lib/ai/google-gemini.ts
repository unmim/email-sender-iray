/**
 * Google Gemini adapter (personal API key — BYOK).
 *
 * Verified 2026-11-13 against ai.google.dev: `POST
 * /v1beta/models/{model}:generateContent` with an `x-goog-api-key` header
 * (the key never appears in the URL, so it cannot leak through request logs
 * or proxy metadata). The response text is in `candidates[0].content.parts`.
 */

import { AI_GOOGLE_GEMINI_BASE_URL } from "./config";
import {
  isRecord,
  readBoundedBody,
  readJsonResponse,
  readNumber,
  readRetryAfterSeconds,
  readString,
  sendAiHttpRequest,
} from "./http";
import {
  AiProviderError,
  type AiAdapter,
  type AiCredentials,
  type AiChatMessage,
  type AiGenerationResult,
  type AiGenerateInput,
  type AiUsage,
} from "./types";
import type { AiImageAttachment } from "@/lib/attachments/types";

interface GeminiErrorInfo {
  message: string;
  status: string;
  reason: string;
}

interface GeminiResponse {
  responseId?: unknown;
  modelVersion?: unknown;
  candidates?: Array<{
    content?: { parts?: Array<{ text?: unknown }> };
    finishReason?: unknown;
  }>;
  usageMetadata?: {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
    totalTokenCount?: unknown;
  };
}

const INVALID_KEY_PATTERN = /api key not valid|api_key_invalid|invalid api key/i;
const MODEL_UNAVAILABLE_PATTERN = /model.*(not found|not supported|is not available)/i;

function parseErrorInfo(text: string): GeminiErrorInfo {
  if (!text) return { message: "", status: "", reason: "" };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.error)) {
      return { message: "", status: "", reason: "" };
    }
    const error = parsed.error;
    let reason = "";
    if (Array.isArray(error.details)) {
      for (const detail of error.details) {
        if (isRecord(detail) && typeof detail.reason === "string") {
          reason = detail.reason;
          break;
        }
      }
    }
    return {
      message: readString(error.message) ?? "",
      status: readString(error.status) ?? "",
      reason,
    };
  } catch {
    return { message: "", status: "", reason: "" };
  }
}

function mapGeminiError(
  status: number,
  retryAfterSeconds: number | null,
  info: GeminiErrorInfo,
): AiProviderError {
  const options = { retryAfterSeconds };
  if (status === 401) {
    return new AiProviderError("AUTH_FAILED", "Google rejected the Gemini API key", options);
  }
  if (status === 403) {
    return new AiProviderError(
      "PERMISSION_DENIED",
      "The Gemini API key is not permitted to use this model",
      options,
    );
  }
  if (status === 429) {
    return new AiProviderError("RATE_LIMITED", "The Gemini rate limit was reached", options);
  }
  if (status === 404 || MODEL_UNAVAILABLE_PATTERN.test(info.message)) {
    return new AiProviderError("INVALID_REQUEST", "The requested Gemini model is not available");
  }
  if (status === 400) {
    const haystack = `${info.message} ${info.reason} ${info.status}`;
    if (INVALID_KEY_PATTERN.test(haystack)) {
      return new AiProviderError(
        "AUTH_FAILED",
        "Google rejected the Gemini API key — replace it in Settings → AI assistant",
      );
    }
    return new AiProviderError("INVALID_REQUEST", "Gemini rejected the request");
  }
  if (status === 503) {
    return new AiProviderError("OVERLOADED", "Gemini is temporarily overloaded", options);
  }
  if (status >= 500) {
    return new AiProviderError("UNAVAILABLE", "Gemini is temporarily unavailable", options);
  }
  return new AiProviderError("INVALID_REQUEST", `Gemini rejected the request (${status})`);
}

function toGeminiContents(
  messages: AiChatMessage[],
  attachments: readonly AiImageAttachment[],
): Array<{
  role: "user" | "model";
  parts: Array<{ text?: string; inline_data?: { mime_type: string; data: string } }>;
}> {
  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text?: string; inline_data?: { mime_type: string; data: string } }>;
  }> = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    contents.push({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    });
  }
  if (attachments.length > 0) {
    for (let index = contents.length - 1; index >= 0; index -= 1) {
      const entry = contents[index];
      if (!entry || entry.role !== "user") continue;
      for (const attachment of attachments) {
        entry.parts.push({
          inline_data: { mime_type: attachment.mimeType, data: attachment.base64 },
        });
      }
      break;
    }
  }
  return contents;
}

function readUsage(usage: GeminiResponse["usageMetadata"]): AiUsage {
  const inputTokens = readNumber(usage?.promptTokenCount);
  const outputTokens = readNumber(usage?.candidatesTokenCount);
  return {
    inputTokens,
    outputTokens,
    totalTokens:
      readNumber(usage?.totalTokenCount) ??
      (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
  };
}

export const googleGeminiAdapter: AiAdapter = {
  slug: "google-gemini",
  displayName: "Google Gemini (your API key)",
  requiresOwnCredentials: true,
  async generateText(
    input: AiGenerateInput,
    credentials?: AiCredentials,
  ): Promise<AiGenerationResult> {
    if (!credentials?.apiKey) {
      throw new AiProviderError("AUTH_FAILED", "No personal API key is configured for Gemini");
    }
    const system = input.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");

    const { response, latencyMs } = await sendAiHttpRequest({
      url: `${AI_GOOGLE_GEMINI_BASE_URL}/models/${encodeURIComponent(input.model)}:generateContent`,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": credentials.apiKey,
      },
      body: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: toGeminiContents(input.messages, input.attachments ?? []),
        generationConfig: { maxOutputTokens: input.maxOutputTokens },
      },
    });

    if (!response.ok) {
      const info = parseErrorInfo(await readBoundedBody(response));
      throw mapGeminiError(response.status, readRetryAfterSeconds(response), info);
    }

    const parsed = await readJsonResponse<GeminiResponse>(response);
    const candidate = parsed.candidates?.[0];
    const text = (candidate?.content?.parts ?? [])
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (!text) {
      throw new AiProviderError("MALFORMED", "The AI provider returned no usable text");
    }
    return {
      text,
      provider: "google-gemini",
      model: input.model,
      usage: readUsage(parsed.usageMetadata),
      latencyMs,
      requestId: readString(parsed.responseId),
      finishReason: readString(candidate?.finishReason),
    };
  },
};
