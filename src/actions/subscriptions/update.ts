"use server";

import { getDb } from "@/lib/db/db";
import { subscriptions } from "@/lib/db/schema";
import type { Subscription } from "@/lib/db/schema";
import { ActionError, serialize, requireAdmin, recordAudit } from "../_lib";
import { eq } from "drizzle-orm";
import { SubscriptionStatus } from "@/lib/db/schema";

interface UpdateSubscriptionInput {
  organizationId: string;
  data: {
    paddleSubscriptionId?: string;
    paddleCustomerId?: string;
    planId?: string;
    includedVolume?: number;
    status?: SubscriptionStatus;
    currentPeriodStart?: string | null;
    currentPeriodEnd?: string | null;
  };
}

export async function updateSubscription({
  organizationId,
  data,
}: UpdateSubscriptionInput): Promise<Subscription> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const session = await requireAdmin();

  const updates: Record<string, unknown> = {};
  if (data.paddleSubscriptionId !== undefined)
    updates.paddleSubscriptionId = data.paddleSubscriptionId;
  if (data.paddleCustomerId !== undefined) updates.paddleCustomerId = data.paddleCustomerId;
  if (data.planId !== undefined) updates.planId = data.planId;
  if (data.includedVolume !== undefined) updates.includedVolume = data.includedVolume;
  if (data.status !== undefined) updates.status = data.status;
  if (data.currentPeriodStart !== undefined) updates.currentPeriodStart = data.currentPeriodStart;
  if (data.currentPeriodEnd !== undefined) updates.currentPeriodEnd = data.currentPeriodEnd;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);
  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(subscriptions)
    .set(updates)
    .where(eq(subscriptions.organizationId, organizationId))
    .returning();

  if (!result) {
    throw new ActionError("Subscription not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: session.user.id,
    action: "admin.subscription_corrected",
    targetType: "subscription",
    targetId: result.id,
    metadata: { fields: changedFields },
  });

  return serialize(result);
}
