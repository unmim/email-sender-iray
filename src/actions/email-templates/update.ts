"use server";

import { getDb } from "@/lib/db/db";
import { emailTemplates } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { SYSTEM_DEFAULT_TEMPLATE_ID, serializeEmailTemplate } from "@/lib/email-templates";
import type { SerializedEmailTemplate } from "@/lib/email-templates";
import { validateTemplateInput } from "./validate";
import { eq, and, ne } from "drizzle-orm";

interface UpdateEmailTemplateInput {
  id: string;
  organizationId: string;
  name?: string;
  subject?: string | null;
  htmlBody?: string;
  textBody?: string | null;
}

export async function updateEmailTemplate({
  id,
  organizationId,
  name,
  subject,
  htmlBody,
  textBody,
}: UpdateEmailTemplateInput): Promise<SerializedEmailTemplate> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (id === SYSTEM_DEFAULT_TEMPLATE_ID) {
    throw new ActionError(
      "The system default template cannot be modified",
      "VALIDATION_ERROR",
      400,
    );
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage templates", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select()
    .from(emailTemplates)
    .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Template not found", "NOT_FOUND", 404);
  }

  let validated;
  try {
    validated = validateTemplateInput({
      name: name ?? existing.name,
      subject: subject !== undefined ? subject : existing.subject,
      htmlBody: htmlBody ?? existing.htmlBody,
      textBody: textBody !== undefined ? textBody : existing.textBody,
    });
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Invalid template",
      "VALIDATION_ERROR",
      400,
    );
  }

  if (validated.name !== existing.name) {
    const [conflict] = await db
      .select({ id: emailTemplates.id })
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.organizationId, organizationId),
          eq(emailTemplates.name, validated.name),
          ne(emailTemplates.id, id),
        ),
      )
      .limit(1);
    if (conflict) {
      throw new ActionError("A template with this name already exists", "CONFLICT", 409);
    }
  }

  const [result] = await db
    .update(emailTemplates)
    .set({
      name: validated.name,
      subject: validated.subject,
      htmlBody: validated.htmlBody,
      textBody: validated.textBody,
      updatedAt: new Date().toISOString(),
    })
    .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Template not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "template.updated",
    targetType: "email_template",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return serialize(serializeEmailTemplate(result));
}
