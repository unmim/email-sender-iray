/**
 * Centralized authentication and authorization service.
 *
 * This replaces the scattered auth checks in src/actions/_lib/auth.ts.
 * All authorization decisions flow through this service.
 */

import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db/db";
import { organizationMembers } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { headers } from "next/headers";
import { AuthenticationError, AuthorizationError, NotFoundError } from "@/domain/errors";
import type { AuthSession, OrganizationMembership } from "@/domain/types";

let cachedSession: AuthSession | null = null;
let cacheKey: string | null = null;

/**
 * Get the current authenticated session.
 * Throws AuthenticationError if not authenticated.
 */
export async function getAuthenticatedSession(): Promise<AuthSession> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    throw new AuthenticationError();
  }

  return {
    user: session.user as AuthSession["user"],
    session: session.session as AuthSession["session"],
  };
}

/**
 * Verify that the current user is a member of the given organization.
 * Returns the membership record with the user attached.
 * Throws if not authenticated or not a member.
 */
export async function verifyOrganizationMembership(
  organizationId: string,
): Promise<OrganizationMembership & { user: AuthSession["user"] }> {
  if (!organizationId) {
    throw new NotFoundError("Organization", organizationId);
  }

  const session = await getAuthenticatedSession();
  const db = getDb();

  const [membership] = await db
    .select({
      id: organizationMembers.id,
      organizationId: organizationMembers.organizationId,
      userId: organizationMembers.userId,
      role: organizationMembers.role,
    })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, session.user.id),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new AuthorizationError("You are not a member of this organization");
  }

  return { ...membership, user: session.user };
}

/**
 * Require the current user to be an admin.
 * Throws AuthorizationError if not admin.
 */
export async function requireAdmin(): Promise<AuthSession> {
  const session = await getAuthenticatedSession();
  const roles = parseRoles(session.user.role);
  if (!roles.includes("admin")) {
    throw new AuthorizationError("Admin access required");
  }
  return session;
}

/**
 * Check if a role string contains the given role.
 */
function parseRoles(roleField: string | null | undefined): string[] {
  if (!roleField) return [];
  return roleField.split(",").map((r) => r.trim());
}
