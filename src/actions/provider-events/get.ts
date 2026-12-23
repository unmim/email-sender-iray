"use server";

import { getDb } from "@/lib/db/db";
import { providerEvents, emailMessages } from "@/lib/db/schema";
import type { ProviderEvent } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound } from "../_lib";
import { eq, desc } from "drizzle-orm";

interface ListProviderEventsInput {
  emailMessageId: string;
  limit?: number;
  offset?: number;
}

export async function listProviderEvents({
  emailMessageId,
  limit = 50,
  offset = 0,
}: ListProviderEventsInput): Promise<ProviderEvent[]> {
  const db = getDb();
  if (!emailMessageId) {
    throw new ActionError("emailMessageId is required", "VALIDATION_ERROR", 400);
  }

  const [msg] = await db
    .select({ organizationId: emailMessages.organizationId })
    .from(emailMessages)
    .where(eq(emailMessages.id, emailMessageId))
    .limit(1);

  if (!msg) {
    throw new ActionError("Email message not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(msg.organizationId, "Email message");

  const results = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.emailMessageId, emailMessageId))
    .orderBy(desc(providerEvents.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(results);
}
