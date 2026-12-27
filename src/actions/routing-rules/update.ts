"use server";

import { getDb } from "@/lib/db/db";
import { routingRules } from "@/lib/db/schema";
import type { RoutingRule } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  isOrgAdmin,
  recordAudit,
} from "../_lib";
import { eq, and } from "drizzle-orm";
import { RoutingMatchType } from "@/lib/db/schema";

type SerializedRoutingRule = Omit<RoutingRule, "providerOrder"> & {
  providerOrder: string[];
};

interface UpdateRoutingRuleInput {
  id: string;
  organizationId: string;
  data: {
    name?: string;
    matchType?: RoutingMatchType;
    matchValue?: string | null;
    providerOrder?: string[];
    priority?: number;
    isActive?: boolean;
  };
}

export async function updateRoutingRule({
  id,
  organizationId,
  data,
}: UpdateRoutingRuleInput): Promise<SerializedRoutingRule> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update routing rules", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (data.name !== undefined) updates.name = data.name;
  if (data.matchType !== undefined) updates.matchType = data.matchType;
  if (data.matchValue !== undefined) updates.matchValue = data.matchValue;
  if (data.providerOrder !== undefined) updates.providerOrder = JSON.stringify(data.providerOrder);
  if (data.priority !== undefined) updates.priority = data.priority;
  if (data.isActive !== undefined) updates.isActive = data.isActive;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);
  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(routingRules)
    .set(updates)
    .where(and(eq(routingRules.id, id), eq(routingRules.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Routing rule not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "routing_rule.updated",
    targetType: "routing_rule",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize({
    ...result,
    providerOrder: parseJson(result.providerOrder, [] as string[]),
  });
}
