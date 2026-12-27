import { AiQuotaError } from "@/lib/ai/quota";
import { AiGenerationError, AiProviderError } from "@/lib/ai/types";
import { DomainError } from "@/domain/errors";

export const AI_ERROR_CODES = {
  DISABLED: "AI_DISABLED",
  CONFIRMATION_REQUIRED: "AI_CONFIRMATION_REQUIRED",
  PROFILE_NOT_ALLOWED: "AI_PROFILE_NOT_ALLOWED",
  QUOTA_EXCEEDED: "AI_QUOTA_EXCEEDED",
  GLOBAL_LIMIT: "AI_GLOBAL_LIMIT",
  TOO_FREQUENT: "AI_TOO_FREQUENT",
  KILLSWITCH: "AI_UNAVAILABLE",
  PROVIDER: "AI_PROVIDER_ERROR",
  PERSONAL_KEY_MISSING: "AI_PERSONAL_KEY_MISSING",
} as const;

export const PROVIDER_ERROR_CODES: Record<string, string> = {
  TIMEOUT: "AI_PROVIDER_TIMEOUT",
  NETWORK: "AI_PROVIDER_NETWORK",
  RATE_LIMITED: "AI_PROVIDER_RATE_LIMITED",
  AUTH_FAILED: "AI_PROVIDER_AUTH_FAILED",
  INSUFFICIENT_QUOTA: "AI_PROVIDER_INSUFFICIENT_QUOTA",
  INVALID_REQUEST: "AI_PROVIDER_INVALID_REQUEST",
  PERMISSION_DENIED: "AI_PROVIDER_PERMISSION_DENIED",
  OVERLOADED: "AI_PROVIDER_OVERLOADED",
  UNAVAILABLE: "AI_PROVIDER_UNAVAILABLE",
  MALFORMED: "AI_PROVIDER_MALFORMED",
  BINDING_MISSING: "AI_PROVIDER_UNAVAILABLE",
};

export const PROVIDER_ERROR_STATUS: Record<string, number> = {
  AI_PROVIDER_TIMEOUT: 504,
  AI_PROVIDER_NETWORK: 502,
  AI_PROVIDER_RATE_LIMITED: 429,
  AI_PROVIDER_AUTH_FAILED: 502,
  AI_PROVIDER_INSUFFICIENT_QUOTA: 402,
  AI_PROVIDER_INVALID_REQUEST: 400,
  AI_PROVIDER_PERMISSION_DENIED: 403,
  AI_PROVIDER_OVERLOADED: 503,
  AI_PROVIDER_UNAVAILABLE: 503,
  AI_PROVIDER_MALFORMED: 502,
  AI_PROVIDER_ERROR: 502,
};

export function mapAiQuotaError(error: AiQuotaError): DomainError {
  const code =
    error.code === "GLOBAL_LIMIT_REACHED"
      ? AI_ERROR_CODES.GLOBAL_LIMIT
      : error.code === "TOO_FREQUENT"
        ? AI_ERROR_CODES.TOO_FREQUENT
        : AI_ERROR_CODES.QUOTA_EXCEEDED;
  return new DomainError(error.message, code, 429);
}

export function mapAiProviderError(error: AiProviderError): DomainError {
  const code = PROVIDER_ERROR_CODES[error.code] ?? AI_ERROR_CODES.PROVIDER;
  const status = PROVIDER_ERROR_STATUS[code] ?? 503;
  return new DomainError(error.message || "The AI provider failed", code, status);
}

export function mapAiGenerationError(error: AiGenerationError): DomainError {
  if (error.code === "KILL_SWITCH") {
    return new DomainError(error.message, AI_ERROR_CODES.KILLSWITCH, 503);
  }
  if (error.code === "PERSONAL_KEY_MISSING") {
    return new DomainError(error.message, AI_ERROR_CODES.PERSONAL_KEY_MISSING, 422);
  }
  if (error.code === "INVALID_CONFIG" || error.code === "NO_TARGETS") {
    return new DomainError(error.message, "VALIDATION_ERROR", 400);
  }
  return new DomainError(error.message, AI_ERROR_CODES.PROVIDER, 502);
}
