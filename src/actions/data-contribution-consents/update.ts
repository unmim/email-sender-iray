"use server";

import { getDb } from "@/lib/db/db";
import { dataContributionConsents } from "@/lib/db/schema";
import type { DataContributionConsent } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { CURRENT_CONSENT_VERSION } from "@/lib/data-contribution";
import { eq } from "drizzle-orm";

interface UpdateDataContributionConsentInput {
  organizationId: string;
  consented: boolean;
  consentedByUserId?: string;
}

export async function updateDataContributionConsent({
  organizationId,
  consented,
  consentedByUserId,
}: UpdateDataContributionConsentInput): Promise<DataContributionConsent> {
  const membership = await verifyOrgMembership(organizationId);

  const db = getDb();
  const now = new Date().toISOString();
  const [existing] = await db
    .select()
    .from(dataContributionConsents)
    .where(eq(dataContributionConsents.organizationId, organizationId))
    .limit(1);

  if (!existing) {
    if (!consented) {
      throw new ActionError("No consent record exists to revoke", "NOT_FOUND", 404);
    }
    const [created] = await db
      .insert(dataContributionConsents)
      .values({
        organizationId,
        consentVersion: CURRENT_CONSENT_VERSION,
        consentedAt: now,
        revokedAt: null,
        consentedByUserId: consentedByUserId ?? membership.userId,
        updatedAt: now,
      })
      .returning();
    if (!created) {
      throw new ActionError("Failed to record consent", "INTERNAL_ERROR", 500);
    }
    return serialize(created);
  }

  const [updated] = await db
    .update(dataContributionConsents)
    .set({
      consentVersion: CURRENT_CONSENT_VERSION,
      consentedAt: consented ? (existing.consentedAt ?? now) : existing.consentedAt,
      revokedAt: consented ? null : now,
      consentedByUserId: consented
        ? (consentedByUserId ?? membership.userId)
        : existing.consentedByUserId,
      updatedAt: now,
    })
    .where(eq(dataContributionConsents.organizationId, organizationId))
    .returning();

  if (!updated) {
    throw new ActionError("Failed to update consent", "INTERNAL_ERROR", 500);
  }
  return serialize(updated);
}
