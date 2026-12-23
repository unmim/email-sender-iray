import { auth } from "./auth";
import { getDb } from "./db/db";
import { user, organizations, organizationMembers, providerCatalog, plans } from "./db/schema";
import { eq, and } from "drizzle-orm";
import { isUniqueConstraintViolation } from "./db/errors";
import { PROVIDER_CATALOG_SEED } from "./provider-catalog-data";
import { PLANS_SEED } from "./plans-data";
import {
  resolveAdminBootstrap,
  type AdminBootstrapConfig,
  type BootstrapEnv,
} from "./bootstrap-config";
import { logError } from "./logging";

declare global {
  var __esiray_seeded: boolean | undefined;
  var __esiray_admin_seeded: boolean | undefined;
}

type AdminConfig = AdminBootstrapConfig;

export async function seed(): Promise<void> {
  const env = await getSeedEnv();
  if (!env) return;

  const { admin, refusalReason } = resolveAdminBootstrap(env);
  if (globalThis.__esiray_seeded && (!admin || globalThis.__esiray_admin_seeded)) {
    return;
  }
  if (refusalReason) {
    logError("seed.admin_bootstrap_refused", new Error(refusalReason));
  }

  const db = getDb();

  let ranCatalogPhase = false;
  if (!globalThis.__esiray_seeded) {
    await Promise.all([seedProviderCatalog(db), seedPlans(db)]);
    globalThis.__esiray_seeded = true;
    ranCatalogPhase = true;
  }

  if (!admin) {
    if (ranCatalogPhase) {
      console.log(
        "[seed] Admin bootstrap skipped (requires ADMIN_EMAIL, ADMIN_PASSWORD, and ALLOW_SEED=true)",
      );
    }
    return;
  }
  if (globalThis.__esiray_admin_seeded) return;

  await ensureAdminBootstrap(db, admin);
  globalThis.__esiray_admin_seeded = true;
}

/**
 * Resolves the Workers env, or null (with a log line) when there is no
 * runtime/binding to seed into. The null path keeps `pnpm build`
 * prerendering green: layouts execute at build time with no D1 binding.
 */
async function getSeedEnv(): Promise<(BootstrapEnv & { DB?: unknown }) | null> {
  const workers = await import("cloudflare:workers").catch(() => null);
  if (!workers) {
    console.log("[seed] Workers runtime unavailable — skipping bootstrap");
    return null;
  }
  if (!workers.env.DB) {
    console.log("[seed] No D1 binding — skipping bootstrap");
    return null;
  }
  return workers.env;
}

async function ensureAdminBootstrap(
  db: ReturnType<typeof getDb>,
  admin: AdminConfig,
): Promise<void> {
  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, admin.email))
    .limit(1);

  let adminUserId: string;
  if (existing) {
    adminUserId = existing.id;
  } else {
    console.log("[seed] First launch detected — creating admin account...");

    adminUserId = await createAdminUser(db, admin);

    await db.update(user).set({ role: "admin" }).where(eq(user.id, adminUserId));

    console.log(`[seed] Admin created`);
  }

  const [defaultOrg] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, "default"))
    .limit(1);

  let orgId: string;
  if (defaultOrg) {
    orgId = defaultOrg.id;
  } else {
    orgId = await createDefaultOrganization(db);

    console.log(`[seed] Default organization created: default`);
  }

  const [membership] = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, orgId),
        eq(organizationMembers.userId, adminUserId),
      ),
    )
    .limit(1);

  if (!membership) {
    await addOwnerMembership(db, orgId, adminUserId);

    console.log(`[seed] Admin added as owner of the default organization`);
  }
}

/**
 * Creates the bootstrap admin account. Two isolates can race on a cold start,
 * so a UNIQUE violation means the other request won: reuse the account it
 * created instead of failing the whole bootstrap.
 */
async function createAdminUser(db: ReturnType<typeof getDb>, admin: AdminConfig): Promise<string> {
  try {
    const result = await auth.api.signUpEmail({
      body: {
        email: admin.email,
        password: admin.password,
        name: admin.name,
      },
    });

    return result.user.id;
  } catch (error: unknown) {
    if (!isUniqueConstraintViolation(error)) throw error;

    const [raced] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, admin.email))
      .limit(1);

    if (!raced) throw error;
    return raced.id;
  }
}

async function createDefaultOrganization(db: ReturnType<typeof getDb>): Promise<string> {
  const orgId = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await db.insert(organizations).values({
      id: orgId,
      name: "Default Organization",
      slug: "default",
      createdAt: now,
      updatedAt: now,
    });

    return orgId;
  } catch (error: unknown) {
    if (!isUniqueConstraintViolation(error)) throw error;

    const [raced] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, "default"))
      .limit(1);

    if (!raced) throw error;
    return raced.id;
  }
}

async function addOwnerMembership(
  db: ReturnType<typeof getDb>,
  orgId: string,
  userId: string,
): Promise<void> {
  try {
    await db.insert(organizationMembers).values({
      organizationId: orgId,
      userId,
      role: "owner",
      createdAt: new Date().toISOString(),
    });
  } catch (error: unknown) {
    if (!isUniqueConstraintViolation(error)) throw error;
  }
}

/**
 * Idempotently insert the canonical email provider catalog. Existing slugs are
 * left untouched so user-created/edited entries are never overwritten.
 */
async function seedProviderCatalog(db: ReturnType<typeof getDb>): Promise<void> {
  const existing = new Set(
    (await db.select({ slug: providerCatalog.slug }).from(providerCatalog)).map((row) => row.slug),
  );

  const missing = PROVIDER_CATALOG_SEED.filter((p) => !existing.has(p.slug));

  if (missing.length === 0) return;

  try {
    await db.insert(providerCatalog).values(missing);
    console.log(`[seed] Seeded ${missing.length} email provider(s) into catalog`);
  } catch (error: unknown) {
    if (!isUniqueConstraintViolation(error)) throw error;
    console.log("[seed] Provider catalog was seeded concurrently — nothing to do");
  }
}

/**
 * Idempotently insert the canonical subscription plan tiers. Existing slugs
 * are left untouched so locally-edited plans are never overwritten.
 */
async function seedPlans(db: ReturnType<typeof getDb>): Promise<void> {
  const existing = new Set(
    (await db.select({ slug: plans.slug }).from(plans)).map((row) => row.slug),
  );

  const missing = PLANS_SEED.filter((p) => !existing.has(p.slug));

  if (missing.length === 0) return;

  try {
    await db.insert(plans).values(missing);
    console.log(`[seed] Seeded ${missing.length} plan tier(s)`);
  } catch (error: unknown) {
    if (!isUniqueConstraintViolation(error)) throw error;
    console.log("[seed] Plans were seeded concurrently — nothing to do");
  }
}
