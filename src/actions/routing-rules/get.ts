"use server";

import { getDb } from "@/lib/db/db";
import { routingRules } from "@/lib/db/schema";
import type { RoutingRule } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, desc } from "drizzle-orm";

type SerializedRoutingRule = Omit<RoutingRule, "providerOrder"> & {
  providerOrder: string[];
};

interface GetRoutingRuleInput {
  id?: string;
  organizationId?: string;
}

export async function getRoutingRule({
  id,
  organizationId,
}: GetRoutingRuleInput): Promise<SerializedRoutingRule | SerializedRoutingRule[]> {
  const db = getDb();
  if (id) {
    const [result] = await db.select().from(routingRules).where(eq(routingRules.id, id)).limit(1);

    if (!result) {
      throw new ActionError("Routing rule not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Routing rule");

    return serialize({
      ...result,
      providerOrder: parseJson(result.providerOrder, [] as string[]),
    });
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(routingRules)
    .where(eq(routingRules.organizationId, organizationId))
    .orderBy(desc(routingRules.createdAt));

  return serialize(
    results.map((r) => ({
      ...r,
      providerOrder: parseJson(r.providerOrder, [] as string[]),
    })),
  );
}
