/**
 * Shared HTTP transport for BYOK provider adapters.
 *
 * Every outbound AI request is bounded by a timeout, and failures are
 * normalized into `AiProviderError` so the failover policy can classify them
 * without provider-specific knowledge. Error bodies are read for machine
 * codes only — they are never echoed into user-visible messages or logs.
 */

import { AI_GENERATION_TIMEOUT_MS } from "./config";
import { AiProviderError } from "./types";

const MAX_ERROR_BODY_CHARS = 4000;
const MAX_RETRY_AFTER_SECONDS = 3600;

export interface AiHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs?: number;
}

export interface AiHttpResponse {
  response: Response;
  latencyMs: number;
}

export async function sendAiHttpRequest(request: AiHttpRequest): Promise<AiHttpResponse> {
  const controller = new AbortController();
  const timeoutMs = request.timeoutMs ?? AI_GENERATION_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    return { response, latencyMs: Date.now() - startedAt };
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    if (controller.signal.aborted) {
      throw new AiProviderError(
        "TIMEOUT",
        "The AI provider did not respond in time. The request may or may not have completed upstream.",
      );
    }
    throw new AiProviderError("NETWORK", "Could not reach the AI provider");
  } finally {
    clearTimeout(timer);
  }
}

export async function readBoundedBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.length > MAX_ERROR_BODY_CHARS ? text.slice(0, MAX_ERROR_BODY_CHARS) : text;
  } catch {
    return "";
  }
}

export async function readJsonResponse<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new AiProviderError("MALFORMED", "The AI provider returned invalid JSON");
  }
}

export function readRetryAfterSeconds(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.ceil(seconds), MAX_RETRY_AFTER_SECONDS);
  }
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return null;
  const delta = Math.ceil((date - Date.now()) / 1000);
  if (delta <= 0) return 0;
  return Math.min(delta, MAX_RETRY_AFTER_SECONDS);
}

export function readRequestId(response: Response, headerName: string): string | null {
  const value = response.headers.get(headerName);
  return value && value.trim() ? value.trim().slice(0, 200) : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
