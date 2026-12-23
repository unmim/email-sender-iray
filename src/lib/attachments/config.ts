/**
 * Limits and accepted formats for recipient-profile attachments (Phase FB).
 *
 * Every number here is a product decision, justified against the verified
 * provider limits (2026-11-14):
 *
 * - Anthropic accepts up to 10 MB of base64 per image (Claude API), with a
 *   maximum of 8000x8000 px per image.
 * - Gemini limits inline image data to a 20 MB total request.
 * - OpenAI rejects images larger than 20 MB.
 * - Cloudflare Workers accept a 100 MB request body.
 *
 * ESIray therefore caps one file at 5 MB (6.7 MB base64, safely under
 * Anthropic's 10 MB per-image limit) and one generation at 8 MB of raw image
 * data (~10.7 MB base64, safely under Gemini's 20 MB inline budget) across
 * at most 4 files. The 4096 px dimension cap keeps token cost predictable
 * and stays far below Anthropic's 8000 px ceiling.
 */

export const SUPPORTED_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type SupportedImageMimeType = (typeof SUPPORTED_IMAGE_MIME_TYPES)[number];

/** Maximum size of a single uploaded file (5 MB). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** Maximum number of files a single generation request may carry. */
export const MAX_ATTACHMENTS_PER_REQUEST = 4;

/** Maximum total raw image bytes a single generation request may carry (8 MB). */
export const MAX_ATTACHMENT_BYTES_PER_REQUEST = 8 * 1024 * 1024;

/** Maximum number of files stored on one recipient profile. */
export const MAX_ATTACHMENTS_PER_PROFILE = 10;

/** Maximum width or height (px) of an accepted image. */
export const MAX_IMAGE_DIMENSION = 4096;

/** Longest accepted attachment file name (characters). */
export const MAX_ATTACHMENT_NAME_CHARS = 120;

export function isSupportedImageMimeType(value: string): value is SupportedImageMimeType {
  return (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}
