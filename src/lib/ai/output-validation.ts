/**
 * Validation of model output before it is returned to the frontend.
 *
 * Generated content is untrusted input: it must be plain text, within the
 * documented size caps, free of control characters and fenced/code markers,
 * and it must carry a usable subject line. Nothing here trusts the model.
 */

import { AI_MAX_BODY_CHARS, AI_MAX_SUBJECT_CHARS } from "./config";
import { AiProviderError } from "./types";
import { sanitizeText } from "./prompts";

const SUBJECT_PREFIX = /^subject\s*:\s*/i;

const CODE_FENCE = /```[a-z]*\n?/gi;

function extractSubjectAndBody(text: string): { subject: string; body: string } | null {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  const lines = normalized.split("\n");
  const first = lines[0] ?? "";
  if (!SUBJECT_PREFIX.test(first)) {
    return null;
  }
  const subject = sanitizeText(first.replace(SUBJECT_PREFIX, ""));
  const body = lines.slice(1).join("\n").trim();
  if (!subject || !body) {
    return null;
  }
  return { subject, body };
}

/**
 * Parses and validates a generated draft. Responses that do not follow the
 * "Subject: …\n\n<body>" contract are rejected as MALFORMED rather than
 * guessed at — a bad model response never reaches the frontend silently.
 */
export function parseGeneratedDraft(text: unknown): { subject: string; body: string } {
  if (typeof text !== "string" || !text.trim()) {
    throw new AiProviderError("MALFORMED", "The model returned an empty response");
  }
  const withoutFences = text.replace(CODE_FENCE, "");
  const parsed = extractSubjectAndBody(withoutFences);
  if (!parsed) {
    throw new AiProviderError(
      "MALFORMED",
      "The model response did not follow the expected subject/body format",
    );
  }
  const { subject, body } = parsed;
  if (subject.length > AI_MAX_SUBJECT_CHARS) {
    throw new AiProviderError("MALFORMED", "The generated subject is too long");
  }
  if (body.length > AI_MAX_BODY_CHARS) {
    throw new AiProviderError("MALFORMED", "The generated body is too long");
  }
  return { subject, body };
}
