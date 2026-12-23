"use server";

import { getDb } from "@/lib/db/db";
import { emailTemplates } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { serializeEmailTemplate } from "@/lib/email-templates";
import type { SerializedEmailTemplate } from "@/lib/email-templates";
import { validateTemplateInput } from "./validate";
import { eq, and } from "drizzle-orm";

interface CreateEmailTemplateInput {
  organizationId: string;
  name: string;
  subject?: string;
  htmlBody: string;
  textBody?: string;
}

export async function createEmailTemplate({
  organizationId,
  name,
  subject,
  htmlBody,
  textBody,
}: CreateEmailTemplateInput): Promise<SerializedEmailTemplate> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage templates", "FORBIDDEN", 403);
  }

  let validated;
  try {
    validated = validateTemplateInput({ name, subject, htmlBody, textBody });
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Invalid template",
      "VALIDATION_ERROR",
      400,
    );
  }

  const [existing] = await db
    .select({ id: emailTemplates.id })
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.organizationId, organizationId),
        eq(emailTemplates.name, validated.name),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("A template with this name already exists", "CONFLICT", 409);
  }

  const [result] = await db
    .insert(emailTemplates)
    .values({
      organizationId,
      name: validated.name,
      subject: validated.subject,
      htmlBody: validated.htmlBody,
      textBody: validated.textBody,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create template", "INTERNAL_ERROR", 500);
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
