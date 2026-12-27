import { eq } from "drizzle-orm";
import { getDb } from "./db/db";
import { organizations, organizationMembers } from "./db/schema";
import { isUniqueConstraintViolation } from "./db/errors";
import { logError } from "./logging";

const MAX_SLUG_LENGTH = 48;
const MAX_NAME_LENGTH = 255;
const SLUG_ATTEMPTS = 3;
const FALLBACK_SLUG = "workspace";
const FALLBACK_NAME = "My workspace";

export interface ProvisionableUser {
  id: string;
  name?: string | null;
  email?: string | null;
}

function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
}

function emailLocalPart(email: string | null | undefined): string {
  return (email ?? "").split("@")[0] ?? "";
}

/**
 * Derives the default organization slug for a new account: the person's name
 * when it contains usable characters, otherwise the email local part.
 */
export function organizationSlugFromUser(user: ProvisionableUser): string {
  const fromName = slugify(user.name ?? "");
  if (fromName) return fromName;

  return slugify(emailLocalPart(user.email)) || FALLBACK_SLUG;
}

function organizationNameFromUser(user: ProvisionableUser): string {
  const name = (user.name ?? "").trim();
  if (name) return name.slice(0, MAX_NAME_LENGTH);

  const localPart = emailLocalPart(user.email).trim();
  return localPart ? localPart.slice(0, MAX_NAME_LENGTH) : FALLBACK_NAME;
}

function withRandomSuffix(baseSlug: string): string {
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  const prefix = baseSlug.slice(0, MAX_SLUG_LENGTH - suffix.length - 1);
  return `${prefix}-${suffix}`;
}

function logFailure(error: unknown): void {
  logError("organization-provisioning.failed", error);
}

/**
 * Gives every new account one organization it owns, so the dashboard is
 * usable immediately after sign-up. Runs from the Better Auth user-create
 * hook and must never throw: a provisioning failure degrades to an empty
 * dashboard, it does not fail account creation.
 *
 * Returns the organization id, or null when provisioning could not complete.
 */
export async function provisionPersonalOrganization(
  user: ProvisionableUser,
): Promise<string | null> {
  if (!user.id) return null;

  const db = getDb();

  try {
    const [existing] = await db
      .select({ organizationId: organizationMembers.organizationId })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, user.id))
      .limit(1);

    if (existing) return existing.organizationId;
  } catch (error: unknown) {
    logFailure(error);
    return null;
  }

  const baseSlug = organizationSlugFromUser(user);
  const name = organizationNameFromUser(user);

  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    const slug = attempt === 0 ? baseSlug : withRandomSuffix(baseSlug);
    const now = new Date().toISOString();
    const orgId = crypto.randomUUID();

    try {
      await db.batch([
        db.insert(organizations).values({
          id: orgId,
          name,
          slug,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(organizationMembers).values({
          id: crypto.randomUUID(),
          organizationId: orgId,
          userId: user.id,
          role: "owner",
          createdAt: now,
        }),
      ]);

      return orgId;
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        logFailure(error);
        return null;
      }
    }
  }

  logFailure(new Error("organization slug unavailable after retries"));
  return null;
}
