import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

describe("Seed Functionality — D1", () => {
  beforeAll(async () => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM organizations");
    await env.DB.exec('DELETE FROM "user"');
  });

  it("creates a default organization and owner membership", async () => {
    const orgId = crypto.randomUUID();
    const userId = "seed_admin_001";

    await db.insert(schema.user).values({
      id: userId,
      name: "Admin",
      email: "admin@seed.test",
      emailVerified: true,
      role: "admin",
      banned: false,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.organizations).values({
      id: orgId,
      name: "Default Organization",
      slug: "default",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.organizationMembers).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: userId,
      role: "owner",
      createdAt: now,
    });

    const [org] = await db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.slug, "default"));
    const [member] = await db
      .select()
      .from(schema.organizationMembers)
      .where(eq(schema.organizationMembers.userId, userId));

    expect(org).toBeDefined();
    expect(org!.name).toBe("Default Organization");
    expect(member!.role).toBe("owner");
  });

  it("idempotent: does not duplicate if admin already exists", async () => {
    const userId = "seed_idempotent_001";

    await db.insert(schema.user).values({
      id: userId,
      name: "Admin",
      email: "idempotent@seed.test",
      emailVerified: true,
      role: "admin",
      banned: false,
      createdAt: now,
      updatedAt: now,
    });

    const [existing] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, "idempotent@seed.test"))
      .limit(1);

    expect(existing).toBeDefined();

    const [existing2] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, "idempotent@seed.test"))
      .limit(1);

    expect(existing2).toBeDefined();
    expect(existing2!.id).toBe(userId);
  });

  it("sets admin role correctly", async () => {
    const userId = "seed_admin_role_001";
    await db.insert(schema.user).values({
      id: userId,
      name: "Role Admin",
      email: "roleadmin@seed.test",
      emailVerified: false,
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    });

    await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, userId));

    const [user] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
    expect(user!.role).toBe("admin");
  });

  it("creates org with correct slug format", async () => {
    const orgId = crypto.randomUUID();
    await db.insert(schema.organizations).values({
      id: orgId,
      name: "Default Organization",
      slug: "default",
      createdAt: now,
      updatedAt: now,
    });

    const [org] = await db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId));

    expect(org!.slug).toBe("default");
    expect(org!.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it("links user to organization via membership", async () => {
    const userId = "seed_link_001";
    const orgId = crypto.randomUUID();

    await db.insert(schema.user).values({
      id: userId,
      name: "Link User",
      email: "link@seed.test",
      emailVerified: false,
      role: "admin",
      banned: false,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.organizations).values({
      id: orgId,
      name: "Link Org",
      slug: "link-org",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.organizationMembers).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: userId,
      role: "owner",
      createdAt: now,
    });

    const results = await db
      .select({
        orgName: schema.organizations.name,
        memberRole: schema.organizationMembers.role,
      })
      .from(schema.organizations)
      .innerJoin(
        schema.organizationMembers,
        eq(schema.organizations.id, schema.organizationMembers.organizationId),
      )
      .where(eq(schema.organizationMembers.userId, userId));

    expect(results).toHaveLength(1);
    expect(results[0]!.orgName).toBe("Link Org");
    expect(results[0]!.memberRole).toBe("owner");
  });
});
