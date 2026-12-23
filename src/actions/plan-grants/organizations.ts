"use server";

import { getDb } from "@/lib/db/db";
import { organizations } from "@/lib/db/schema";
import { serialize, requireAdmin } from "../_lib";
import { asc } from "drizzle-orm";

export interface GrantableOrganization {
  id: string;
  name: string;
  slug: string;
}

const ORGANIZATION_LIST_LIMIT = 500;

/**
 * Lists every organization so a platform admin can pick the target of a
 * manual grant. Organization membership is irrelevant here: the operator
 * grants plans across organizations (platform admin only).
 */
export async function listOrganizationsForPlanGrants(): Promise<GrantableOrganization[]> {
  const db = getDb();
  await requireAdmin();

  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
    })
    .from(organizations)
    .orderBy(asc(organizations.name))
    .limit(ORGANIZATION_LIST_LIMIT);

  return serialize(rows);
}
