"use server";

import { getDb } from "@/lib/db/db";
import { plans } from "@/lib/db/schema";
import type { Plan } from "@/lib/db/schema";
import { ActionError, serialize, parseJson, getSession } from "../_lib";
import { eq, desc } from "drizzle-orm";

interface GetPlanInput {
  id?: string;
  slug?: string;
}

export type SerializedPlan = Omit<Plan, "features"> & {
  features: Record<string, unknown>;
};

export async function getPlan({ id, slug }: GetPlanInput): Promise<SerializedPlan> {
  const db = getDb();
  if (id) {
    const [result] = await db.select().from(plans).where(eq(plans.id, id)).limit(1);

    if (!result) {
      throw new ActionError("Plan not found", "NOT_FOUND", 404);
    }

    return serialize({
      ...result,
      features: parseJson(result.features, {} as Record<string, unknown>),
    });
  }

  if (slug) {
    const [result] = await db.select().from(plans).where(eq(plans.slug, slug)).limit(1);

    if (!result) {
      throw new ActionError("Plan not found", "NOT_FOUND", 404);
    }

    return serialize({
      ...result,
      features: parseJson(result.features, {} as Record<string, unknown>),
    });
  }

  throw new ActionError("Either id or slug is required", "VALIDATION_ERROR", 400);
}

export async function listPlans(): Promise<SerializedPlan[]> {
  const db = getDb();
  await getSession();

  const results = await db
    .select()
    .from(plans)
    .where(eq(plans.isActive, true))
    .orderBy(plans.priceMicros);

  return serialize(
    results.map((r) => ({
      ...r,
      features: parseJson(r.features, {} as Record<string, unknown>),
    })),
  );
}
