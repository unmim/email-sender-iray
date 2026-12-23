"use server";

import { getDb } from "@/lib/db/db";
import { providerHealth, emailProviders } from "@/lib/db/schema";
import type { ProviderHealth } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, isOrgAdmin } from "../_lib";
import { eq } from "drizzle-orm";
import { ProviderHealthStatus } from "@/lib/db/schema";

interface UpdateProviderHealthInput {
  emailProviderId: string;
  status?: ProviderHealthStatus;
  consecutiveFailures?: number;
  lastFailureAt?: string | null;
  lastSuccessAt?: string | null;
  circuitOpenUntil?: string | null;
}

export async function updateProviderHealth({
  emailProviderId,
  status,
  consecutiveFailures,
  lastFailureAt,
  lastSuccessAt,
  circuitOpenUntil,
}: UpdateProviderHealthInput): Promise<ProviderHealth> {
  const db = getDb();
  if (!emailProviderId) {
    throw new ActionError("emailProviderId is required", "VALIDATION_ERROR", 400);
  }

  const [ep] = await db
    .select({ organizationId: emailProviders.organizationId })
    .from(emailProviders)
    .where(eq(emailProviders.id, emailProviderId))
    .limit(1);

  if (!ep) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  const membership = await verifyOrgMembershipOrNotFound(ep.organizationId, "Email provider");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update provider health", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (status !== undefined) updates.status = status;
  if (consecutiveFailures !== undefined) updates.consecutiveFailures = consecutiveFailures;
  if (lastFailureAt !== undefined) updates.lastFailureAt = lastFailureAt;
  if (lastSuccessAt !== undefined) updates.lastSuccessAt = lastSuccessAt;
  if (circuitOpenUntil !== undefined) updates.circuitOpenUntil = circuitOpenUntil;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(providerHealth)
    .set(updates)
    .where(eq(providerHealth.emailProviderId, emailProviderId))
    .returning();

  if (!result) {
    throw new ActionError("Provider health not found", "NOT_FOUND", 404);
  }

  return serialize(result);
}
