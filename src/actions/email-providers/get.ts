"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, desc } from "drizzle-orm";

interface GetEmailProviderInput {
  id?: string;
  organizationId?: string;
}

const PUBLIC_COLUMNS = {
  id: emailProviders.id,
  organizationId: emailProviders.organizationId,
  providerId: emailProviders.providerId,
  displayName: emailProviders.displayName,
  isEnabled: emailProviders.isEnabled,
  priority: emailProviders.priority,
  costOverrideMicros: emailProviders.costOverrideMicros,
  dailyLimit: emailProviders.dailyLimit,
  monthlyLimit: emailProviders.monthlyLimit,
  createdAt: emailProviders.createdAt,
  updatedAt: emailProviders.updatedAt,
};

export async function getEmailProvider({ id, organizationId }: GetEmailProviderInput) {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select(PUBLIC_COLUMNS)
      .from(emailProviders)
      .where(eq(emailProviders.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Email provider not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Email provider");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select(PUBLIC_COLUMNS)
    .from(emailProviders)
    .where(eq(emailProviders.organizationId, organizationId))
    .orderBy(desc(emailProviders.createdAt));

  return serialize(results);
}
