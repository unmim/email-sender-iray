"use server";

import { getDb } from "@/lib/db/db";
import { sendingDomains } from "@/lib/db/schema";
import type { SendingDomain } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin } from "../_lib";
import { eq, and } from "drizzle-orm";
import { assertSendingDomainCap } from "@/lib/plan-limits";

interface CreateSendingDomainInput {
  organizationId: string;
  domain: string;
}

export async function createSendingDomain({
  organizationId,
  domain,
}: CreateSendingDomainInput): Promise<SendingDomain> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!domain || typeof domain !== "string") {
    throw new ActionError("domain is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can add sending domains", "FORBIDDEN", 403);
  }

  const trimmedDomain = domain.trim().toLowerCase();

  await assertSendingDomainCap(organizationId);

  const [existing] = await db
    .select({ id: sendingDomains.id })
    .from(sendingDomains)
    .where(
      and(
        eq(sendingDomains.organizationId, organizationId),
        eq(sendingDomains.domain, trimmedDomain),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError(
      "This domain is already registered for this organization",
      "CONFLICT",
      409,
    );
  }

  const [result] = await db
    .insert(sendingDomains)
    .values({
      organizationId,
      domain: trimmedDomain,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create sending domain", "INTERNAL_ERROR", 500);
  }

  return serialize(result);
}
