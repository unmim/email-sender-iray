import { sanitizeEmailHtml } from "@/lib/html-sanitize";
import { extractTemplateVariables, findUnknownVariables } from "@/lib/email-templates";

export const MAX_TEMPLATE_HTML_BYTES = 200_000;
export const MAX_TEMPLATE_TEXT_BYTES = 50_000;
export const MAX_TEMPLATE_NAME_LENGTH = 120;
export const MAX_TEMPLATE_SUBJECT_LENGTH = 500;

export interface ValidatedTemplateInput {
  name: string;
  subject: string | null;
  htmlBody: string;
  textBody: string | null;
}

export function validateTemplateInput(input: {
  name?: string;
  subject?: string | null;
  htmlBody?: string;
  textBody?: string | null;
}): ValidatedTemplateInput {
  const name = input.name?.trim() ?? "";
  if (!name) {
    throw new Error("Template name is required");
  }
  if (name.length > MAX_TEMPLATE_NAME_LENGTH) {
    throw new Error("Template name must be 120 characters or fewer");
  }

  const subject = input.subject?.trim() || null;
  if (subject && subject.length > MAX_TEMPLATE_SUBJECT_LENGTH) {
    throw new Error("Template subject must be 500 characters or fewer");
  }

  if (!input.htmlBody || !input.htmlBody.trim()) {
    throw new Error("Template HTML body is required");
  }
  if (input.htmlBody.length > MAX_TEMPLATE_HTML_BYTES) {
    throw new Error("Template HTML body must be 200KB or smaller");
  }

  const htmlBody = sanitizeEmailHtml(input.htmlBody);
  if (!extractTemplateVariables(htmlBody).includes("content")) {
    throw new Error("Template HTML must contain a {{content}} placeholder");
  }
  const unknownHtml = findUnknownVariables(htmlBody);
  if (unknownHtml.length > 0) {
    throw new Error(`Unknown template variable: ${unknownHtml.join(", ")}`);
  }

  let textBody: string | null = null;
  if (input.textBody && input.textBody.trim()) {
    if (input.textBody.length > MAX_TEMPLATE_TEXT_BYTES) {
      throw new Error("Template text body must be 50KB or smaller");
    }
    textBody = input.textBody;
    if (!extractTemplateVariables(textBody).includes("content")) {
      throw new Error("Template text body must contain a {{content}} placeholder");
    }
    const unknownText = findUnknownVariables(textBody);
    if (unknownText.length > 0) {
      throw new Error(`Unknown template variable: ${unknownText.join(", ")}`);
    }
  }

  return { name, subject, htmlBody, textBody };
}
