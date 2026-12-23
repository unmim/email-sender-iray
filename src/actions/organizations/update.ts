"use server";

import { getDb } from "@/lib/db/db";
import { organizations } from "@/lib/db/schema";
import type { Organization } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  isOrgAdmin,
  isUniqueConstraintViolation,
  recordAudit,
} from "../_lib";
import { eq } from "drizzle-orm";

interface UpdateOrganizationInput {
  id: string;
  data: {
    name?: string;
    slug?: string;
  };
}

export async function updateOrganization({
  id,
  data,
}: UpdateOrganizationInput): Promise<Organization> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(id);

  if (!isOrgAdmin(membership)) {
    throw new ActionError(
      "Only owners and admins can update organization settings",
      "FORBIDDEN",
      403,
    );
  }

  const updates: Record<string, unknown> = {};
  if (data.name !== undefined) updates.name = data.name.trim();
  if (data.slug !== undefined) {
    const trimmedSlug = data.slug.trim().toLowerCase();
    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, trimmedSlug))
      .limit(1);

    if (existing && existing.id !== id) {
      throw new ActionError("An organization with this slug already exists", "CONFLICT", 409);
    }
    updates.slug = trimmedSlug;
  }

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);
  updates.updatedAt = new Date().toISOString();

  let result: Organization | undefined;
  try {
    [result] = await db
      .update(organizations)
      .set(updates)
      .where(eq(organizations.id, id))
      .returning();
  } catch (error: unknown) {
    if (isUniqueConstraintViolation(error)) {
      throw new ActionError("An organization with this slug already exists", "CONFLICT", 409);
    }
    throw error;
  }

  if (!result) {
    throw new ActionError("Organization not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId: id,
    actorUserId: membership.userId,
    action: "organization.updated",
    targetType: "organization",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize(result);
}
