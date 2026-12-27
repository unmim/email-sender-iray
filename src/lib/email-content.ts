import { and, eq } from "drizzle-orm";
import type { getDb } from "@/lib/db/db";
import { emailTemplates } from "@/lib/db/schema";
import {
  SYSTEM_DEFAULT_TEMPLATE_ID,
  getSystemDefaultTemplate,
  htmlToPlainText,
  plainTextToHtml,
  renderTemplateHtml,
  renderTemplateText,
} from "@/lib/email-templates";

type Db = ReturnType<typeof getDb>;

export interface EmailTemplateContent {
  id: string;
  htmlBody: string;
  textBody: string | null;
}

export interface EmailContentVariables {
  name: string;
  email: string;
  company: string;
}

export interface RenderedEmailContent {
  templateId: string;
  htmlBody: string;
  textBody: string | null;
}

export async function resolveEmailTemplate(
  db: Db,
  organizationId: string,
  templateId: string | null | undefined,
): Promise<EmailTemplateContent> {
  if (!templateId || templateId === SYSTEM_DEFAULT_TEMPLATE_ID) {
    const system = getSystemDefaultTemplate();
    return { id: system.id, htmlBody: system.htmlBody, textBody: system.textBody };
  }

  const [row] = await db
    .select()
    .from(emailTemplates)
    .where(
      and(eq(emailTemplates.id, templateId), eq(emailTemplates.organizationId, organizationId)),
    )
    .limit(1);

  if (!row) {
    const system = getSystemDefaultTemplate();
    return { id: system.id, htmlBody: system.htmlBody, textBody: system.textBody };
  }

  return { id: row.id, htmlBody: row.htmlBody, textBody: row.textBody };
}

/**
 * Renders template variables only. HTML sanitization is deliberately not done
 * here: content is sanitized at its write boundary (compose, template save,
 * schedule save), and this module is also loaded by the jobs Worker, which
 * must stay free of DOM-oriented dependencies.
 */
export function renderEmailContent(
  template: EmailTemplateContent,
  htmlBody: string | null | undefined,
  textBody: string | null | undefined,
  variables: EmailContentVariables,
): RenderedEmailContent {
  const vars = { content: "", ...variables };

  const renderedTextBody = textBody ? renderTemplateText(textBody, vars) : "";

  // The template's content slot is filled from the HTML body when there is
  // one. A message that only has a plain-text body (the AI draft flow writes
  // plain text, and the schedule/compose forms allow a text-only message)
  // would otherwise be delivered with an HTML part that has no content at
  // all — clients that prefer text/html would show an empty email. The text
  // is escaped before it becomes markup, so it can never inject HTML.
  const renderedBodyHtml = htmlBody
    ? renderTemplateHtml(htmlBody, vars)
    : renderedTextBody.trim()
      ? plainTextToHtml(renderedTextBody)
      : "";

  // The plain-text part carries the same content as the HTML part. When the
  // message has no plain-text body, the HTML body is converted to text
  // instead of leaving the text part with an empty content slot (which
  // shipped only the template footer to plain-text-only clients).
  const renderedBodyText = textBody
    ? renderedTextBody
    : htmlBody
      ? htmlToPlainText(renderedBodyHtml)
      : "";

  const renderedHtml = renderTemplateHtml(template.htmlBody, {
    ...vars,
    content: renderedBodyHtml,
  });
  const renderedText = template.textBody
    ? renderTemplateText(template.textBody, { ...vars, content: renderedBodyText })
    : renderedBodyText || null;

  return { templateId: template.id, htmlBody: renderedHtml, textBody: renderedText };
}
