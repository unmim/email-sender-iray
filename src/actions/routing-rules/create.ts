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
import { eq } from "drizzle-orm";
import { RoutingMatchType } from "@/lib/db/schema";
import { assertRoutingRuleCap } from "@/lib/plan-limits";

type SerializedRoutingRule = Omit<RoutingRule, "providerOrder"> & {
  providerOrder: string[];
};

interface CreateRoutingRuleInput {
  organizationId: string;
  name: string;
  matchType?: RoutingMatchType;
  matchValue?: string;
  providerOrder?: string[];
  priority?: number;
  isActive?: boolean;
}

export async function createRoutingRule({
  organizationId,
  name,
  matchType = "all",
  matchValue,
  providerOrder = [],
  priority = 100,
  isActive = true,
}: CreateRoutingRuleInput): Promise<SerializedRoutingRule> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    throw new ActionError("name is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can create routing rules", "FORBIDDEN", 403);
  }

  await assertRoutingRuleCap(organizationId);

  const [result] = await db
    .insert(routingRules)
    .values({
      organizationId,
      name: name.trim(),
      matchType,
      matchValue: matchValue || null,
      providerOrder: JSON.stringify(providerOrder),
      priority,
      isActive,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create routing rule", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "routing_rule.created",
    targetType: "routing_rule",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return serialize({
    ...result,
    providerOrder: parseJson(result.providerOrder, [] as string[]),
  });
}
