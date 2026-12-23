"use server";

import { getDb } from "@/lib/db/db";
import { domainProviderVerifications, sendingDomains } from "@/lib/db/schema";
import { checkDomainDnsRecords } from "@/lib/domain-verification/check";
import { parseDnsRecordExpectations } from "@/lib/domain-verification/records";
import type { DomainVerificationCheckResult } from "@/lib/domain-verification/types";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, isOrgAdmin } from "../_lib";
import { eq } from "drizzle-orm";

interface CheckDomainProviderVerificationInput {
  id: string;
}

export interface CheckDomainProviderVerificationResult {
  verification: {
    id: string;
    sendingDomainId: string;
    emailProviderId: string;
    status: string;
    dnsRecords: ReturnType<typeof parseDnsRecordExpectations>;
    lastCheckedAt: string | null;
    verifiedAt: string | null;
  };
  result: DomainVerificationCheckResult;
}

/**
 * Resolves the expected DNS records of a sending domain and records the
 * outcome.
 *
 * A transient resolver failure never changes the status — it is reported so
 * the operator can try again instead of chasing a misconfiguration that does
 * not exist.
 */
export async function checkDomainProviderVerification({
  id,
}: CheckDomainProviderVerificationInput): Promise<CheckDomainProviderVerificationResult> {
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const db = getDb();

  const [verification] = await db
    .select()
    .from(domainProviderVerifications)
    .where(eq(domainProviderVerifications.id, id))
    .limit(1);

  if (!verification) {
    throw new ActionError("Verification not found", "NOT_FOUND", 404);
  }

  const [domain] = await db
    .select({ organizationId: sendingDomains.organizationId })
    .from(sendingDomains)
    .where(eq(sendingDomains.id, verification.sendingDomainId))
    .limit(1);

  if (!domain) {
    throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
  }

  const membership = await verifyOrgMembershipOrNotFound(domain.organizationId, "Sending domain");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can verify sending domains", "FORBIDDEN", 403);
  }

  const records = parseDnsRecordExpectations(verification.dnsRecords);
  const result = await checkDomainDnsRecords(records);

  const updates: {
    status?: string;
    lastCheckedAt?: string;
    verifiedAt?: string | null;
  } = { lastCheckedAt: result.checkedAt };

  if (!result.resolverError) {
    updates.status = result.status;
    updates.verifiedAt = result.status === "verified" ? result.checkedAt : null;
  }

  const [updated] = await db
    .update(domainProviderVerifications)
    .set(updates)
    .where(eq(domainProviderVerifications.id, id))
    .returning();

  if (!updated) {
    throw new ActionError("Verification not found", "NOT_FOUND", 404);
  }

  return serialize({
    verification: {
      id: updated.id,
      sendingDomainId: updated.sendingDomainId,
      emailProviderId: updated.emailProviderId,
      status: updated.status,
      dnsRecords: parseDnsRecordExpectations(updated.dnsRecords),
      lastCheckedAt: updated.lastCheckedAt,
      verifiedAt: updated.verifiedAt,
    },
    result,
  });
}
