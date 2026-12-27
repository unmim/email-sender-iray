"use server";

import { getDb } from "@/lib/db/db";
import { organizations, organizationMembers } from "@/lib/db/schema";
import type { Organization } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound, getSession } from "../_lib";
import { CURRENT_ORGANIZATION_COOKIE } from "@/lib/current-organization";
import { asc, eq, or } from "drizzle-orm";
import { cookies } from "next/headers";

interface GetOrganizationInput {
  id?: string;
  slug?: string;
}

export async function getOrganization({ id, slug }: GetOrganizationInput): Promise<Organization> {
  const db = getDb();
  if (!id && !slug) {
    throw new ActionError("Either id or slug is required", "VALIDATION_ERROR", 400);
  }

  const conditions = [];
  if (id) conditions.push(eq(organizations.id, id));
  if (slug) conditions.push(eq(organizations.slug, slug));

  const [org] = await db
    .select()
    .from(organizations)
    .where(or(...conditions))
    .limit(1);

  if (!org) {
    throw new ActionError("Organization not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(org.id, "Organization");

  return serialize(org);
}

/**
 * The organization the user last worked in, if the request carries it.
 *
 * The cookie is a per-browser preference; a missing, unreadable or foreign
 * value simply yields `null` and the default ordering is used.
 */
async function readCurrentOrganizationId(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const value = cookieStore.get(CURRENT_ORGANIZATION_COOKIE)?.value;
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Lists the organizations the signed-in user belongs to.
 *
 * The organization the user last worked in comes first, so every dashboard
 * page opens in the same organization. The remaining organizations keep their
 * creation order.
 */
export async function listOrganizations(): Promise<(Organization & { role: string })[]> {
  const db = getDb();
  const session = await getSession();
  const userId = session.user.id;

  const results = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      createdAt: organizations.createdAt,
      updatedAt: organizations.updatedAt,
      role: organizationMembers.role,
    })
    .from(organizations)
    .innerJoin(organizationMembers, eq(organizations.id, organizationMembers.organizationId))
    .where(eq(organizationMembers.userId, userId))
    .orderBy(asc(organizations.createdAt), asc(organizations.id));

  const currentId = await readCurrentOrganizationId();
  if (!currentId) return serialize(results);

  const currentIndex = results.findIndex((row) => row.id === currentId);
  if (currentIndex <= 0) return serialize(results);

  const current = results[currentIndex];
  if (!current) return serialize(results);

  const ordered = [current, ...results.slice(0, currentIndex), ...results.slice(currentIndex + 1)];
  return serialize(ordered);
}
