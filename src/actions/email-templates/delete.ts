"use server";

import { getDb } from "@/lib/db/db";
import { emailTemplates } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import {
  SYSTEM_DEFAULT_TEMPLATE_ID,
  getSystemDefaultTemplate,
  serializeEmailTemplate,
} from "@/lib/email-templates";
import type { SerializedEmailTemplate } from "@/lib/email-templates";
import { eq, and } from "drizzle-orm";

interface DeleteEmailTemplateInput {
  id: string;
  organizationId: string;
}

export async function deleteEmailTemplate({
  id,
  organizationId,
}: DeleteEmailTemplateInput): Promise<SerializedEmailTemplate> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (id === SYSTEM_DEFAULT_TEMPLATE_ID) {
    throw new ActionError("The system default template cannot be deleted", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage templates", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(emailTemplates)
    .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Template not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "template.deleted",
    targetType: "email_template",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return serialize(serializeEmailTemplate(result));
}

interface DuplicateEmailTemplateInput {
  id: string;
  organizationId: string;
}

export async function duplicateEmailTemplate({
  id,
  organizationId,
}: DuplicateEmailTemplateInput): Promise<SerializedEmailTemplate> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage templates", "FORBIDDEN", 403);
  }

  const [source] =
    id === SYSTEM_DEFAULT_TEMPLATE_ID
      ? [null]
      : await db
          .select()
          .from(emailTemplates)
          .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, organizationId)))
          .limit(1);

  if (id !== SYSTEM_DEFAULT_TEMPLATE_ID && !source) {
    throw new ActionError("Template not found", "NOT_FOUND", 404);
  }

  const systemDefault = id === SYSTEM_DEFAULT_TEMPLATE_ID ? getSystemDefaultTemplate() : null;
  const baseName = systemDefault?.name ?? source?.name ?? "Template";
  const baseSubject = systemDefault ? null : (source?.subject ?? null);
  const baseHtml = systemDefault?.htmlBody ?? source?.htmlBody ?? "";
  const baseText = systemDefault?.textBody ?? source?.textBody ?? null;

  let copyName = `${baseName} (copy)`;
  for (let attempt = 2; attempt <= 10; attempt++) {
    const [conflict] = await db
      .select({ id: emailTemplates.id })
      .from(emailTemplates)
      .where(
        and(eq(emailTemplates.organizationId, organizationId), eq(emailTemplates.name, copyName)),
      )
      .limit(1);
    if (!conflict) break;
    copyName = `${baseName} (copy ${attempt})`;
  }

  const [existing] = await db
    .select({ id: emailTemplates.id })
    .from(emailTemplates)
    .where(
      and(eq(emailTemplates.organizationId, organizationId), eq(emailTemplates.name, copyName)),
    )
    .limit(1);
  if (existing) {
    throw new ActionError("Too many copies of this template", "CONFLICT", 409);
  }

  const [result] = await db
    .insert(emailTemplates)
    .values({
      organizationId,
      name: copyName,
      subject: baseSubject,
      htmlBody: baseHtml,
      textBody: baseText,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to duplicate template", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "template.created",
    targetType: "email_template",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return serialize(serializeEmailTemplate(result));
}
