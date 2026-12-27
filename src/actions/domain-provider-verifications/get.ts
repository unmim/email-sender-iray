"use server";

import { getDb } from "@/lib/db/db";
import { domainProviderVerifications, sendingDomains } from "@/lib/db/schema";
import type { DomainProviderVerification } from "@/lib/db/schema";
import { ActionError, serialize, parseJson, verifyOrgMembershipOrNotFound } from "../_lib";
import { eq } from "drizzle-orm";

type SerializedDomainProviderVerification = Omit<DomainProviderVerification, "dnsRecords"> & {
  dnsRecords: Record<string, unknown>[];
};

interface GetDomainProviderVerificationInput {
  id?: string;
  sendingDomainId?: string;
}

export async function getDomainProviderVerification({
  id,
  sendingDomainId,
}: GetDomainProviderVerificationInput): Promise<
  SerializedDomainProviderVerification | SerializedDomainProviderVerification[]
> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(domainProviderVerifications)
      .where(eq(domainProviderVerifications.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Verification not found", "NOT_FOUND", 404);
    }

    const [domain] = await db
      .select({ organizationId: sendingDomains.organizationId })
      .from(sendingDomains)
      .where(eq(sendingDomains.id, result.sendingDomainId))
      .limit(1);

    if (!domain) {
      throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(domain.organizationId, "Domain verification");

    return serialize({
      ...result,
      dnsRecords: parseJson(result.dnsRecords, [] as Record<string, unknown>[]),
    });
  }

  if (!sendingDomainId) {
    throw new ActionError("Either id or sendingDomainId is required", "VALIDATION_ERROR", 400);
  }

  const [domain] = await db
    .select({ organizationId: sendingDomains.organizationId })
    .from(sendingDomains)
    .where(eq(sendingDomains.id, sendingDomainId))
    .limit(1);

  if (!domain) {
    throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(domain.organizationId, "Sending domain");

  const results = await db
    .select()
    .from(domainProviderVerifications)
    .where(eq(domainProviderVerifications.sendingDomainId, sendingDomainId));

  return serialize(
    results.map((r) => ({
      ...r,
      dnsRecords: parseJson(r.dnsRecords, [] as Record<string, unknown>[]),
    })),
  );
}
