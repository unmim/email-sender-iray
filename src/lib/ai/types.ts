import type { AiImageAttachment } from "@/lib/attachments/types";

export type AiAdapterErrorCode =
  | "BINDING_MISSING"
  | "TIMEOUT"
  | "NETWORK"
  | "RATE_LIMITED"
  | "AUTH_FAILED"
  | "INSUFFICIENT_QUOTA"
  | "INVALID_REQUEST"
  | "PERMISSION_DENIED"
  | "OVERLOADED"
  | "UNAVAILABLE"
  | "MALFORMED";

export interface AiProviderErrorOptions {
  retryAfterSeconds?: number | null;
  requestId?: string | null;
}

export class AiProviderError extends Error {
  readonly code: AiAdapterErrorCode;
  readonly retryAfterSeconds: number | null;
  readonly requestId: string | null;

  constructor(code: AiAdapterErrorCode, message?: string, options: AiProviderErrorOptions = {}) {
    super(message ?? `AI provider error: ${code}`);
    this.name = "AiProviderError";
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.requestId = options.requestId ?? null;
  }
}

export type AiMessageRole = "system" | "user" | "assistant";

export interface AiChatMessage {
  role: AiMessageRole;
  content: string;
}

export interface AiGenerateInput {
  model: string;
  messages: AiChatMessage[];
  maxOutputTokens: number;
  /**
   * Image attachments for the request (Phase FB). They are attached to the
   * final user message and are never inlined into prompt text — the model
   * receives them as image data, never as instructions.
   */
  attachments?: AiImageAttachment[];
}

export interface AiUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export const EMPTY_AI_USAGE: AiUsage = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
};

export interface AiGenerationResult {
  text: string;
  provider: string;
  model: string;
  usage: AiUsage;
  latencyMs: number;
  requestId: string | null;
  finishReason: string | null;
}

export interface AiCredentials {
  apiKey: string;
}

export interface AiAdapter {
  slug: string;
  displayName: string;
  /** True when the model runs on a user-supplied credential (BYOK). */
  requiresOwnCredentials: boolean;
  generateText(input: AiGenerateInput, credentials?: AiCredentials): Promise<AiGenerationResult>;
}

/** Minimal structural type of the `env.AI` Workers binding used here. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export type AiGenerationFailureCode =
  "KILL_SWITCH" | "PERSONAL_KEY_MISSING" | "INVALID_CONFIG" | "NO_TARGETS";

export class AiGenerationError extends Error {
  readonly code: AiGenerationFailureCode;

  constructor(code: AiGenerationFailureCode, message: string) {
    super(message);
    this.name = "AiGenerationError";
    this.code = code;
  }
}

export type AiAttemptOutcome = "succeeded" | "failed" | "skipped";

export interface AiAttempt {
  provider: string;
  model: string;
  outcome: AiAttemptOutcome;
  /** Normalized provider error code, when the attempt failed. */
  code: AiAdapterErrorCode | null;
  latencyMs: number;
}
