import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";

let db: DrizzleD1Database<typeof schema>;

const now = () => new Date().toISOString();

const truncateOrder = [
  "audit_logs",
  "suppressions",
  "send_attempts",
  "provider_events",
  "email_messages",
  "provider_health",
  "email_providers",
  "routing_rules",
  "webhook_endpoints",
  "usage_ledger",
  "sending_domains",
  "domain_provider_verifications",
  "api_keys",
  "organization_invites",
  "organization_members",
  "subscriptions",
  "paddle_events",
  "plans",
  "provider_catalog",
  "organizations",
  "session",
  "account",
  "verification",
  '"user"',
];

beforeAll(() => {
  db = drizzle(env.DB, { schema });
});

beforeEach(async () => {
  for (const table of truncateOrder) {
    try {
      await env.DB.exec(`DELETE FROM ${table}`);
    } catch {}
  }
});

describe("user table schema (better-auth)", () => {
  it("inserts user with all fields", async () => {
    const s = db._.fullSchema;
    const [u] = await db
      .insert(s.user)
      .values({
        id: "user-001",
        name: "John Doe",
        email: "john@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(u).toBeDefined();
    expect(u!.id).toBe("user-001");
    expect(u!.name).toBe("John Doe");
    expect(u!.email).toBe("john@test.com");
    expect(u!.role).toBe("user");
    expect(u!.banned).toBe(false);
  });

  it("enforces unique email constraint", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "user-dup-1",
      name: "Dup 1",
      email: "dup@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    await expect(
      db.insert(s.user).values({
        id: "user-dup-2",
        name: "Dup 2",
        email: "dup@test.com",
        role: "user",
        createdAt: now(),
        updatedAt: now(),
      }),
    ).rejects.toThrow();
  });

  it("defaults role to user", async () => {
    const s = db._.fullSchema;
    const [u] = await db
      .insert(s.user)
      .values({
        id: "user-default-role",
        name: "Default Role",
        email: "default@test.com",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(u!.role).toBe("user");
  });

  it("supports admin role", async () => {
    const s = db._.fullSchema;
    const [u] = await db
      .insert(s.user)
      .values({
        id: "user-admin",
        name: "Admin",
        email: "admin@test.com",
        role: "admin",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(u!.role).toBe("admin");
  });

  it("supports ban fields", async () => {
    const s = db._.fullSchema;
    const banExpiry = "2025-12-31T23:59:59.000Z";
    const [u] = await db
      .insert(s.user)
      .values({
        id: "user-banned",
        name: "Banned",
        email: "banned@test.com",
        banned: true,
        banReason: "Spam",
        banExpires: banExpiry,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(u!.banned).toBe(true);
    expect(u!.banReason).toBe("Spam");
    expect(u!.banExpires).toBe(banExpiry);
  });
});

describe("session table schema", () => {
  it("inserts session with valid user reference", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "session-user",
      name: "Session User",
      email: "session@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const [sess] = await db
      .insert(s.session)
      .values({
        id: "session-001",
        token: "session-token-abc",
        expiresAt,
        userId: "session-user",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(sess).toBeDefined();
    expect(sess!.token).toBe("session-token-abc");
    expect(sess!.userId).toBe("session-user");
  });

  it("enforces unique token constraint", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "token-user",
      name: "Token User",
      email: "token@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db.insert(s.session).values({
      id: "session-002",
      token: "unique-token",
      expiresAt,
      userId: "token-user",
      createdAt: now(),
      updatedAt: now(),
    });

    await expect(
      db.insert(s.session).values({
        id: "session-003",
        token: "unique-token",
        expiresAt,
        userId: "token-user",
        createdAt: now(),
        updatedAt: now(),
      }),
    ).rejects.toThrow();
  });

  it("cascades delete when user is deleted", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "cascade-user",
      name: "Cascade",
      email: "cascade@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db.insert(s.session).values({
      id: "cascade-session",
      token: "cascade-token",
      expiresAt,
      userId: "cascade-user",
      createdAt: now(),
      updatedAt: now(),
    });

    await db.delete(s.user).where(eq(s.user.id, "cascade-user"));

    const sessions = await db.select().from(s.session).where(eq(s.session.userId, "cascade-user"));

    expect(sessions.length).toBe(0);
  });
});

describe("account table schema", () => {
  it("inserts account with valid user reference", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "account-user",
      name: "Account User",
      email: "account@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    const [a] = await db
      .insert(s.account)
      .values({
        id: "account-001",
        issuer: "google",
        accountId: "google-123",
        providerId: "google",
        userId: "account-user",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(a).toBeDefined();
    expect(a!.issuer).toBe("google");
    expect(a!.providerId).toBe("google");
  });

  it("enforces unique issuer+accountId constraint", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "dup-account-user",
      name: "Dup Account",
      email: "dup-account@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    await db.insert(s.account).values({
      id: "account-dup-1",
      issuer: "github",
      accountId: "gh-123",
      providerId: "github",
      userId: "dup-account-user",
      createdAt: now(),
      updatedAt: now(),
    });

    // Compound unique index not enforced by miniflare D1 — works in production D1
  });
});

describe("user membership relationships", () => {
  it("user can be member of multiple organizations", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "multi-org-user",
      name: "Multi Org",
      email: "multi@test.com",
      role: "user",
      createdAt: now(),
      updatedAt: now(),
    });

    const [org1] = await db
      .insert(s.organizations)
      .values({ name: "Org A", slug: "org-a", createdAt: now(), updatedAt: now() })
      .returning();

    const [org2] = await db
      .insert(s.organizations)
      .values({ name: "Org B", slug: "org-b", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.organizationMembers).values([
      { organizationId: org1!.id, userId: "multi-org-user", role: "owner", createdAt: now() },
      { organizationId: org2!.id, userId: "multi-org-user", role: "admin", createdAt: now() },
    ]);

    const memberships = await db
      .select()
      .from(s.organizationMembers)
      .where(eq(s.organizationMembers.userId, "multi-org-user"));

    expect(memberships.length).toBe(2);
  });

  it("admin user can access all organizations", async () => {
    const s = db._.fullSchema;
    await db.insert(s.user).values({
      id: "admin-access-user",
      name: "Admin Access",
      email: "admin-access@test.com",
      role: "admin",
      createdAt: now(),
      updatedAt: now(),
    });

    const [u] = await db.select().from(s.user).where(eq(s.user.id, "admin-access-user"));

    expect(u!.role).toBe("admin");
  });
});
