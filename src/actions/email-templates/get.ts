"use server";

import { getDb } from "@/lib/db/db";
import { emailTemplates, organizations } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import {
  SYSTEM_DEFAULT_TEMPLATE_ID,
  getSystemDefaultTemplate,
  htmlToPlainText,
  plainTextToHtml,
  serializeEmailTemplate,
  renderTemplateHtml,
  renderTemplateText,
} from "@/lib/email-templates";
import type { SerializedEmailTemplate } from "@/lib/email-templates";
import { sanitizeEmailHtml } from "@/lib/html-sanitize";
import { eq, and, desc } from "drizzle-orm";

interface GetEmailTemplateInput {
  id?: string;
  organizationId?: string;
}

export async function getEmailTemplate({
  id,
  organizationId,
}: GetEmailTemplateInput): Promise<SerializedEmailTemplate | SerializedEmailTemplate[]> {
  if (id === SYSTEM_DEFAULT_TEMPLATE_ID) {
    return serialize(getSystemDefaultTemplate());
  }

  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(emailTemplates)
      .where(eq(emailTemplates.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Template not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Template");

    return serialize(serializeEmailTemplate(result));
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.organizationId, organizationId))
    .orderBy(desc(emailTemplates.createdAt));

  return serialize(results.map(serializeEmailTemplate));
}

interface ListEmailTemplatesInput {
  organizationId: string;
  limit?: number;
  offset?: number;
}

export interface EmailTemplateList {
  defaultTemplate: SerializedEmailTemplate;
  templates: SerializedEmailTemplate[];
}

export async function listEmailTemplates({
  organizationId,
  limit = 50,
  offset = 0,
}: ListEmailTemplatesInput): Promise<EmailTemplateList> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.organizationId, organizationId))
    .orderBy(desc(emailTemplates.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize({
    defaultTemplate: getSystemDefaultTemplate(),
    templates: results.map(serializeEmailTemplate),
  });
}

interface PreviewEmailTemplateInput {
  organizationId: string;
  templateId?: string;
  htmlBody?: string;
  textBody?: string;
  contentHtml?: string;
  contentText?: string;
}

export interface EmailTemplatePreview {
  html: string;
  text: string;
}

const PREVIEW_NAME = "Jane Doe";
const PREVIEW_EMAIL = "jane@example.com";

async function resolvePreviewCompany(
  db: ReturnType<typeof getDb>,
  organizationId: string,
): Promise<string> {
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return org?.name ?? "your company";
}

export async function previewEmailTemplate({
  organizationId,
  templateId,
  htmlBody,
  textBody,
  contentHtml,
  contentText,
}: PreviewEmailTemplateInput): Promise<EmailTemplatePreview> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  let html = htmlBody ? sanitizeEmailHtml(htmlBody) : "";
  let text = textBody ?? "";
  if (templateId) {
    if (templateId === SYSTEM_DEFAULT_TEMPLATE_ID) {
      const system = getSystemDefaultTemplate();
      html = system.htmlBody;
      text = system.textBody ?? "";
    } else {
      const [row] = await db
        .select()
        .from(emailTemplates)
        .where(
          and(eq(emailTemplates.id, templateId), eq(emailTemplates.organizationId, organizationId)),
        )
        .limit(1);
      if (!row) {
        throw new ActionError("Template not found", "NOT_FOUND", 404);
      }
      html = row.htmlBody;
      text = row.textBody ?? "";
    }
  }

  if (!html.trim()) {
    throw new ActionError("Nothing to preview", "VALIDATION_ERROR", 400);
  }

  const company = await resolvePreviewCompany(db, organizationId);
  // The preview must show what will actually be sent: a message that only has
  // a plain-text body (the AI draft flow writes plain text) previews the
  // placeholder instead of the body otherwise.
  const sanitizedContentHtml = contentHtml ? sanitizeEmailHtml(contentHtml) : null;
  const mirroredText = sanitizedContentHtml ? htmlToPlainText(sanitizedContentHtml) : "";
  const bodyText = contentText ?? mirroredText;
  const content = sanitizedContentHtml
    ? sanitizedContentHtml
    : contentText
      ? plainTextToHtml(contentText)
      : "<p>Hello — this is a preview of your message body.</p>";
  const vars = {
    content,
    name: PREVIEW_NAME,
    email: PREVIEW_EMAIL,
    company,
  };

  try {
    return serialize({
      html: renderTemplateHtml(html, vars),
      text: text ? renderTemplateText(text, { ...vars, content: bodyText }) : "",
    });
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Cannot preview template",
      "VALIDATION_ERROR",
      400,
    );
  }
}
