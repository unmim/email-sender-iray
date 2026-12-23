/**
 * The organization the dashboard is currently working in.
 *
 * Every dashboard page lists the user's organizations and works in the first
 * one. Without a remembered choice that "first" is always the oldest
 * organization, so an organization the user created later would be ignored by
 * every page except the organizations list.
 *
 * The choice is kept in a cookie instead of the database: it is a per-browser
 * preference, not organization data, and it must not require a schema change.
 * The cookie value is only ever used to *reorder* the organizations the
 * authenticated user already owns, so a stale or foreign value can never widen
 * access — it simply does not match and the default order is used.
 *
 * This module is client-safe: it touches `document.cookie` only.
 */

export const CURRENT_ORGANIZATION_COOKIE = "esiray_current_organization";

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export interface OrganizationIdentity {
  id: string;
}

/**
 * Remembers the organization the user switched to.
 *
 * `SameSite=Lax` keeps the cookie off cross-site requests; the value is an
 * organization id, never a credential.
 */
export function rememberCurrentOrganization(organizationId: string): void {
  if (typeof document === "undefined") return;
  if (!organizationId) return;
  document.cookie = `${CURRENT_ORGANIZATION_COOKIE}=${encodeURIComponent(organizationId)}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
}

/**
 * Resolves the organization a select was switched to and remembers it.
 *
 * Returns `null` when the value matches none of the user's organizations, so
 * a page can never switch to an organization it does not own.
 */
export function selectCurrentOrganization<T extends OrganizationIdentity>(
  organizations: T[],
  organizationId: string,
): T | null {
  const organization = organizations.find((org) => org.id === organizationId) ?? null;
  if (organization) rememberCurrentOrganization(organization.id);
  return organization;
}
