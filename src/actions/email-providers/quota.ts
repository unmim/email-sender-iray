"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders } from "@/lib/db/schema";
import { ActionError, verifyOrgMembership } from "../_lib";
import { eq } from "drizzle-orm";
import { getProviderQuotaUsage, type ProviderQuotaUsage } from "@/lib/provider-quota";

interface GetProviderQuotaInput {
  organizationId: string;
}

export type { ProviderQuotaUsage };

export async function getProviderQuota({
  organizationId,
}: GetProviderQuotaInput): Promise<Record<string, ProviderQuotaUsage>> {
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const db = getDb();
  const connections = await db
    .select({ id: emailProviders.id })
    .from(emailProviders)
    .where(eq(emailProviders.organizationId, organizationId));

  return getProviderQuotaUsage(
    db,
    organizationId,
    connections.map((connection) => connection.id),
  );
}
