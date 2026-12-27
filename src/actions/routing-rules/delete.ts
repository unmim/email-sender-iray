"use server";

import { getDb } from "@/lib/db/db";
import { routingRules } from "@/lib/db/schema";
import type { RoutingRule } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface DeleteRoutingRuleInput {
  id: string;
  organizationId: string;
}

export async function deleteRoutingRule({
  id,
  organizationId,
}: DeleteRoutingRuleInput): Promise<RoutingRule> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can delete routing rules", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(routingRules)
    .where(and(eq(routingRules.id, id), eq(routingRules.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Routing rule not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "routing_rule.deleted",
    targetType: "routing_rule",
    targetId: id,
  });

  return serialize(result);
}
