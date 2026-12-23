"use server";

import { getDb } from "@/lib/db/db";
import { providerHealth, emailProviders } from "@/lib/db/schema";
import type { ProviderHealth } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound } from "../_lib";
import { eq } from "drizzle-orm";

interface GetProviderHealthInput {
  emailProviderId: string;
}

export async function getProviderHealth({
  emailProviderId,
}: GetProviderHealthInput): Promise<ProviderHealth> {
  const db = getDb();
  if (!emailProviderId) {
    throw new ActionError("emailProviderId is required", "VALIDATION_ERROR", 400);
  }

  const [result] = await db
    .select()
    .from(providerHealth)
    .where(eq(providerHealth.emailProviderId, emailProviderId))
    .limit(1);

  if (!result) {
    throw new ActionError("Provider health not found", "NOT_FOUND", 404);
  }

  const [ep] = await db
    .select({ organizationId: emailProviders.organizationId })
    .from(emailProviders)
    .where(eq(emailProviders.id, emailProviderId))
    .limit(1);

  if (!ep) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(ep.organizationId, "Email provider");

  return serialize(result);
}
