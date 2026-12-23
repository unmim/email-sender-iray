"use server";

import { getDb } from "@/lib/db/db";
import { domainProviderVerifications, sendingDomains } from "@/lib/db/schema";
import {
  serializeDnsRecordExpectations,
  validateDnsRecord,
  type DnsRecordInput,
} from "@/lib/domain-verification/records";
import type { DnsRecordExpectation } from "@/lib/domain-verification/types";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, isOrgAdmin } from "../_lib";
import { eq } from "drizzle-orm";

interface SetDomainProviderVerificationRecordsInput {
  id: string;
  records: DnsRecordInput[];
}

export interface SetDomainProviderVerificationRecordsResult {
  id: string;
  status: string;
  dnsRecords: DnsRecordExpectation[];
  lastCheckedAt: string | null;
  verifiedAt: string | null;
}

/**
 * Stores the DNS records the provider dashboard asks for.
 *
 * This is the path for providers that do not expose their DNS records
 * through an API: the operator pastes them once and ESIray checks them
 * against live DNS from then on.
 */
export async function setDomainProviderVerificationRecords({
  id,
  records,
}: SetDomainProviderVerificationRecordsInput): Promise<SetDomainProviderVerificationRecordsResult> {
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new ActionError("At least one DNS record is required", "VALIDATION_ERROR", 400);
  }

  const db = getDb();

  const [verification] = await db
    .select({
      id: domainProviderVerifications.id,
      sendingDomainId: domainProviderVerifications.sendingDomainId,
    })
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

  const validated = records.map((record) => validateDnsRecord(record));
  const invalid = validated.find((entry) => !entry.ok);
  if (invalid && !invalid.ok) {
    throw new ActionError(invalid.error.message, "VALIDATION_ERROR", 400);
  }

  const dnsRecords = validated
    .map((entry) => (entry.ok ? entry.record : null))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const [updated] = await db
    .update(domainProviderVerifications)
    .set({
      dnsRecords: serializeDnsRecordExpectations(dnsRecords),
      status: "pending",
      lastCheckedAt: null,
      verifiedAt: null,
    })
    .where(eq(domainProviderVerifications.id, id))
    .returning();

  if (!updated) {
    throw new ActionError("Verification not found", "NOT_FOUND", 404);
  }

  return serialize({
    id: updated.id,
    status: updated.status,
    dnsRecords,
    lastCheckedAt: updated.lastCheckedAt,
    verifiedAt: updated.verifiedAt,
  });
}
