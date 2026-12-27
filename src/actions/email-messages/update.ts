"use server";

import { getDb } from "@/lib/db/db";
import { emailMessages } from "@/lib/db/schema";
import type { EmailMessage } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, isOrgAdmin } from "../_lib";
import { eq } from "drizzle-orm";
import { MessageStatus } from "@/lib/db/schema";

interface UpdateEmailMessageInput {
  id: string;
  data: {
    status?: MessageStatus;
    finalProviderId?: string | null;
    attemptCount?: number;
    totalCostMicros?: string;
    completedAt?: string | null;
  };
}

export async function updateEmailMessage({
  id,
  data,
}: UpdateEmailMessageInput): Promise<EmailMessage> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const [existing] = await db
    .select({ organizationId: emailMessages.organizationId })
    .from(emailMessages)
    .where(eq(emailMessages.id, id))
    .limit(1);

  if (!existing) {
    throw new ActionError("Email message not found", "NOT_FOUND", 404);
  }

  const membership = await verifyOrgMembershipOrNotFound(existing.organizationId, "Email message");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update email messages", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (data.status !== undefined) updates.status = data.status;
  if (data.finalProviderId !== undefined) updates.finalProviderId = data.finalProviderId;
  if (data.attemptCount !== undefined) updates.attemptCount = data.attemptCount;
  if (data.totalCostMicros !== undefined) updates.totalCostMicros = data.totalCostMicros;
  if (data.completedAt !== undefined) updates.completedAt = data.completedAt;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const [result] = await db
    .update(emailMessages)
    .set(updates)
    .where(eq(emailMessages.id, id))
    .returning();

  if (!result) {
    throw new ActionError("Email message not found", "NOT_FOUND", 404);
  }

  return serialize(result);
}
