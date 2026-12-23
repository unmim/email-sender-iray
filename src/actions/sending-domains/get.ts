"use server";

import { getDb } from "@/lib/db/db";
import { sendingDomains } from "@/lib/db/schema";
import type { SendingDomain } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq } from "drizzle-orm";

interface GetSendingDomainInput {
  id?: string;
  organizationId?: string;
}

export async function getSendingDomain({
  id,
  organizationId,
}: GetSendingDomainInput): Promise<SendingDomain | SendingDomain[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(sendingDomains)
      .where(eq(sendingDomains.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Sending domain not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Sending domain");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(sendingDomains)
    .where(eq(sendingDomains.organizationId, organizationId));

  return serialize(results);
}
