"use server";

import { getDb } from "@/lib/db/db";
import { subscriptions } from "@/lib/db/schema";
import type { Subscription } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { eq } from "drizzle-orm";

interface GetSubscriptionInput {
  organizationId: string;
}

export async function getSubscription({
  organizationId,
}: GetSubscriptionInput): Promise<Subscription | null> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const [result] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);

  // A subscription is legitimately optional: an organization on the free tier
  // has no subscription row. Return null rather than throwing 404.
  if (!result) {
    return null;
  }

  return serialize(result);
}
