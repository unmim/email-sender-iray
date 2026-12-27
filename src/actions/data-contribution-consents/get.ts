"use server";

import { getDb } from "@/lib/db/db";
import { dataContributionConsents } from "@/lib/db/schema";
import type { DataContributionConsent } from "@/lib/db/schema";
import { serialize, verifyOrgMembership } from "../_lib";
import { eq } from "drizzle-orm";

interface GetDataContributionConsentInput {
  organizationId: string;
}

export async function getDataContributionConsent({
  organizationId,
}: GetDataContributionConsentInput): Promise<DataContributionConsent | null> {
  await verifyOrgMembership(organizationId);

  const db = getDb();
  const [consent] = await db
    .select()
    .from(dataContributionConsents)
    .where(eq(dataContributionConsents.organizationId, organizationId))
    .limit(1);

  return serialize(consent ?? null);
}
