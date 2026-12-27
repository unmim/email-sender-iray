"use server";

import { getDb } from "@/lib/db/db";
import { organizations, organizationMembers } from "@/lib/db/schema";
import type { Organization } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  getSession,
  isUniqueConstraintViolation,
  recordAudit,
} from "../_lib";

interface CreateOrganizationInput {
  name: string;
  slug: string;
}

export async function createOrganization({
  name,
  slug,
}: CreateOrganizationInput): Promise<Organization> {
  const db = getDb();
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    throw new ActionError("name is required", "VALIDATION_ERROR", 400);
  }
  if (!slug || typeof slug !== "string" || slug.trim().length === 0) {
    throw new ActionError("slug is required", "VALIDATION_ERROR", 400);
  }

  const session = await getSession();
  const userId = session.user.id;
  const trimmedName = name.trim();
  const trimmedSlug = slug.trim().toLowerCase();

  // Pre-generate IDs so both INSERTs can run atomically in a single D1 batch.
  // D1 does not support SQL BEGIN/COMMIT; `db.batch()` executes statements in
  // an implicit transaction. The UNIQUE constraint on `slug` enforces
  // uniqueness, and on conflict the whole batch is rolled back.
  const now = new Date().toISOString();
  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();

  const orgRow: Organization = {
    id: orgId,
    name: trimmedName,
    slug: trimmedSlug,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.batch([
      db.insert(organizations).values(orgRow),
      db.insert(organizationMembers).values({
        id: memberId,
        organizationId: orgId,
        userId,
        role: "owner",
        createdAt: now,
      }),
    ]);
  } catch (error: unknown) {
    if (isUniqueConstraintViolation(error)) {
      throw new ActionError("An organization with this slug already exists", "CONFLICT", 409);
    }
    throw error;
  }

  await recordAudit({
    organizationId: orgId,
    actorUserId: userId,
    action: "organization.created",
    targetType: "organization",
    targetId: orgId,
    metadata: { name: trimmedName, slug: trimmedSlug },
  });

  return serialize(orgRow);
}
