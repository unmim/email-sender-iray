/**
 * Consent and selection rules for attachments (Phase FB, FB.2).
 *
 * Two independent gates decide whether a file may travel to a provider:
 *
 * 1. **Capability** — the target model must accept image input at all.
 * 2. **Consent** — the organization must have explicitly authorized that
 *    provider for that specific file when the file was uploaded.
 *
 * A target that fails either gate is skipped rather than silently degraded:
 * a draft that was meant to see the logo must not be written without it.
 */

import { aiModelSupportsImages, isAiProviderId, type AiProviderId } from "@/lib/ai/catalog";
import type { AiImageAttachment } from "./types";

export function parseAttachmentProviderAllowlist(raw: string | null | undefined): AiProviderId[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const providers: AiProviderId[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    if (!isAiProviderId(entry)) continue;
    if (!providers.includes(entry)) providers.push(entry);
  }
  return providers;
}

export function serializeAttachmentProviderAllowlist(providers: readonly string[]): string {
  const allowed = providers.filter((provider): provider is AiProviderId =>
    isAiProviderId(provider),
  );
  return JSON.stringify([...new Set(allowed)]);
}

export function isAttachmentAllowedForProvider(
  allowedProviders: readonly string[],
  providerId: string,
): boolean {
  return allowedProviders.includes(providerId);
}

export function canProviderModelAcceptImages(providerId: string, modelId: string): boolean {
  return aiModelSupportsImages(providerId, modelId);
}

export interface AttachmentPartition<T> {
  allowed: T[];
  blocked: T[];
}

/**
 * Splits attachments into the ones a provider may receive and the ones it
 * must not receive (missing consent or a text-only model).
 */
export function partitionAttachmentsForProvider<T extends AiImageAttachment>(
  attachments: readonly T[],
  providerId: string,
  modelId: string,
): AttachmentPartition<T> {
  const allowed: T[] = [];
  const blocked: T[] = [];
  const acceptsImages = canProviderModelAcceptImages(providerId, modelId);
  for (const attachment of attachments) {
    if (acceptsImages && isAttachmentAllowedForProvider(attachment.allowedProviders, providerId)) {
      allowed.push(attachment);
    } else {
      blocked.push(attachment);
    }
  }
  return { allowed, blocked };
}

/** Human-readable explanation for a provider that cannot receive a file. */
export function describeAttachmentBlock(
  attachment: AiImageAttachment,
  providerId: string,
  modelId: string,
): string {
  if (!canProviderModelAcceptImages(providerId, modelId)) {
    return "The selected model does not accept images";
  }
  if (!isAttachmentAllowedForProvider(attachment.allowedProviders, providerId)) {
    return "This file is not shared with that provider";
  }
  return "The file cannot be sent";
}
