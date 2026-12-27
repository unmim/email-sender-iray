"use server";

import { getDb } from "@/lib/db/db";
import {
  domainProviderVerifications,
  emailProviders,
  providerCatalog,
  sendingDomains,
} from "@/lib/db/schema";
import type { DomainProviderVerification } from "@/lib/db/schema";
import { getAdapter } from "@/lib/providers";
import { decryptCredentials } from "@/lib/provider-credentials";
import {
  parseDnsRecordExpectations,
  serializeDnsRecordExpectations,
} from "@/lib/domain-verification/records";
import type { DnsRecordExpectation } from "@/lib/domain-verification/types";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, isOrgAdmin } from "../_lib";
import { and, eq } from "drizzle-orm";

export type SerializedDomainProviderVerification = Omit<
  DomainProviderVerification,
  "dnsRecords"
> & {
  dnsRecords: DnsRecordExpectation[];
};

export interface StartDomainProviderVerificationInput {
  sendingDomainId: string;
  emailProviderId: string;
}

export interface StartDomainProviderVerificationResult {
  verification: SerializedDomainProviderVerification;
  /** True when the provider itself reports the DNS records it expects. */
  providerSupported: boolean;
  /** What the operator has to do when the provider has no records API. */
  instructions?: string;
  /** Set when the provider API could not be reached — the operator can still
   *  paste the records the provider dashboard shows. */
  providerError?: string;
}

interface VerificationContext {
  organizationId: string;
  domain: string;
  providerSlug: string;
  encryptedCredentials: string;
}

/**
 * Loads the domain, the provider connection and the caller's membership in
 * one place so every verification action enforces the same rules.
 */
async function loadVerificationContext(
  sendingDomainId: string,
  emailProviderId: string,
): Promise<VerificationContext> {
  if (!sendingDomainId) {
    throw new ActionError("sendingDomainId is required", "VALIDATION_ERROR", 400);
  }
  if (!emailProviderId) {
    throw new ActionError("emailProviderId is required", "VALIDATION_ERROR", 400);
  }

  const db = getDb();

  const [domain] = await db
    .select({
      id: sendingDomains.id,
      domain: sendingDomains.domain,
      organizationId: sendingDomains.organizationId,
    })
    .from(sendingDomains)
    .where(eq(sendingDomains.id, sendingDomainId))
    .limit(1);

  if (!domain) {
    throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
  }

  const membership = await verifyOrgMembershipOrNotFound(domain.organizationId, "Sending domain");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can verify sending domains", "FORBIDDEN", 403);
  }

  const [provider] = await db
    .select({
      id: emailProviders.id,
      organizationId: emailProviders.organizationId,
      encryptedCredentials: emailProviders.encryptedCredentials,
      catalogSlug: providerCatalog.slug,
    })
    .from(emailProviders)
    .innerJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
    .where(eq(emailProviders.id, emailProviderId))
    .limit(1);

  if (!provider || provider.organizationId !== domain.organizationId) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  return {
    organizationId: domain.organizationId,
    domain: domain.domain,
    providerSlug: provider.catalogSlug,
    encryptedCredentials: provider.encryptedCredentials,
  };
}

/**
 * Compares two sets of expected records so a restart only resets the
 * verification when the provider actually asks for something different.
 */
function recordsMatch(left: DnsRecordExpectation[], right: DnsRecordExpectation[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((record, index) => {
    const other = right[index];
    if (!other) return false;
    return record.type === other.type && record.name === other.name && record.value === other.value;
  });
}

/**
 * Starts (or restarts) the DNS verification of a domain with a provider.
 *
 * When the provider exposes its DNS records through an API, the expected
 * records are fetched and stored; otherwise the operator pastes the records
 * the provider dashboard shows (see `setDomainProviderVerificationRecords`).
 * The row is created when it does not exist yet, so the action is safe to
 * call again after the records changed at the provider.
 *
 * A provider that answers without any records — because the domain is not
 * set up there yet — never clears the records ESIray already stores, and a
 * verification that is still valid keeps its status when nothing changed.
 */
export async function startDomainProviderVerification({
  sendingDomainId,
  emailProviderId,
}: StartDomainProviderVerificationInput): Promise<StartDomainProviderVerificationResult> {
  const context = await loadVerificationContext(sendingDomainId, emailProviderId);
  const db = getDb();

  const [existing] = await db
    .select()
    .from(domainProviderVerifications)
    .where(
      and(
        eq(domainProviderVerifications.sendingDomainId, sendingDomainId),
        eq(domainProviderVerifications.emailProviderId, emailProviderId),
      ),
    )
    .limit(1);

  const adapter = getAdapter(context.providerSlug);

  let records: DnsRecordExpectation[] = existing
    ? parseDnsRecordExpectations(existing.dnsRecords)
    : [];
  let providerSupported = false;
  let instructions: string | undefined;
  let providerError: string | undefined;

  if (adapter?.getDomainVerificationRecords) {
    providerSupported = true;
    try {
      const credentials = await decryptCredentials(context.encryptedCredentials);
      const providerRecords = await adapter.getDomainVerificationRecords(
        context.domain,
        credentials,
      );
      if (providerRecords.records.length > 0) records = providerRecords.records;
      instructions = providerRecords.instructions;
    } catch (error) {
      providerError =
        error instanceof Error
          ? `Could not read the DNS records from the provider: ${error.message}`
          : "Could not read the DNS records from the provider";
    }
  } else {
    instructions = `Add the DNS records shown in the ${adapter?.displayName ?? "provider"} dashboard below, then check them.`;
  }

  const dnsRecords = serializeDnsRecordExpectations(records);

  if (existing) {
    if (!recordsMatch(parseDnsRecordExpectations(existing.dnsRecords), records)) {
      await db
        .update(domainProviderVerifications)
        .set({ dnsRecords, status: "pending", verifiedAt: null, lastCheckedAt: null })
        .where(eq(domainProviderVerifications.id, existing.id));
    }
  } else {
    await db
      .insert(domainProviderVerifications)
      .values({
        sendingDomainId,
        emailProviderId,
        dnsRecords,
        status: "pending",
      })
      .onConflictDoNothing();
  }

  const [row] = await db
    .select()
    .from(domainProviderVerifications)
    .where(
      and(
        eq(domainProviderVerifications.sendingDomainId, sendingDomainId),
        eq(domainProviderVerifications.emailProviderId, emailProviderId),
      ),
    )
    .limit(1);

  if (!row) {
    throw new ActionError("Failed to create verification", "INTERNAL_ERROR", 500);
  }

  const result: StartDomainProviderVerificationResult = {
    verification: {
      ...row,
      dnsRecords: parseDnsRecordExpectations(row.dnsRecords),
    },
    providerSupported,
  };
  if (instructions !== undefined) result.instructions = instructions;
  if (providerError !== undefined) result.providerError = providerError;

  return serialize(result);
}
