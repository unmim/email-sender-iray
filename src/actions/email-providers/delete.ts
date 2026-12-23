"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders } from "@/lib/db/schema";
import type { EmailProvider } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  isOrgAdmin,
  isForeignKeyConstraintViolation,
  recordAudit,
} from "../_lib";
import { eq, and } from "drizzle-orm";

interface DeleteEmailProviderInput {
  id: string;
  organizationId: string;
}

export async function deleteEmailProvider({
  id,
  organizationId,
}: DeleteEmailProviderInput): Promise<{ id: string }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can delete email providers", "FORBIDDEN", 403);
  }

  let result: EmailProvider | undefined;
  try {
    [result] = await db
      .delete(emailProviders)
      .where(and(eq(emailProviders.id, id), eq(emailProviders.organizationId, organizationId)))
      .returning();
  } catch (error) {
    if (isForeignKeyConstraintViolation(error)) {
      throw new ActionError(
        "Email provider is still referenced by existing records and cannot be deleted. Disable it instead.",
        "CONFLICT",
        409,
      );
    }
    throw error;
  }

  if (!result) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "provider.disconnected",
    targetType: "email_provider",
    targetId: id,
    metadata: { providerId: result.providerId, displayName: result.displayName },
  });

  return serialize({ id: result.id });
}
