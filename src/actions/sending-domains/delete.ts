"use server";

import { getDb } from "@/lib/db/db";
import { sendingDomains } from "@/lib/db/schema";
import type { SendingDomain } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin } from "../_lib";
import { eq, and } from "drizzle-orm";

interface DeleteSendingDomainInput {
  id: string;
  organizationId: string;
}

export async function deleteSendingDomain({
  id,
  organizationId,
}: DeleteSendingDomainInput): Promise<SendingDomain> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can delete sending domains", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(sendingDomains)
    .where(and(eq(sendingDomains.id, id), eq(sendingDomains.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
  }

  return serialize(result);
}
