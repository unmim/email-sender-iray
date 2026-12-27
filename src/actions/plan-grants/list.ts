"use server";

import { getDb } from "@/lib/db/db";
import { serialize, requireAdmin } from "../_lib";
import { listGrants } from "@/lib/plan-grants";
import type { PlanGrantView } from "./types";

interface ListPlanGrantsInput {
  organizationId?: string;
}

/**
 * Lists manual plan grants (platform admin only), newest first.
 */
export async function listPlanGrants({ organizationId }: ListPlanGrantsInput = {}): Promise<
  PlanGrantView[]
> {
  const db = getDb();
  await requireAdmin();

  const entries = await listGrants(db, { organizationId });

  return serialize(
    entries.map(({ grant, plan, organization }) => ({
      id: grant.id,
      organizationId: grant.organizationId,
      organizationName: organization.name,
      planId: grant.planId,
      planSlug: plan.slug,
      planName: plan.name,
      reason: grant.reason,
      startsAt: grant.startsAt,
      endsAt: grant.endsAt,
      revokedAt: grant.revokedAt,
      createdAt: grant.createdAt,
    })),
  );
}
