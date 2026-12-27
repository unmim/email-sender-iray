import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { fakeApiKeyPrefix } from "../helpers/fake-keys";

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

async function createTestUser(
  id: string,
  overrides: { name?: string; email?: string; role?: string } = {},
) {
  const s = db._.fullSchema;
  const [u] = await db
    .insert(s.user)
    .values({
      id,
      name: overrides.name || `User ${id}`,
      email: overrides.email || `${id}@test.com`,
      role: overrides.role || "user",
      createdAt: now(),
      updatedAt: now(),
    })
    .returning();
  return u!;
}

describe("organizations table schema", () => {
  it("inserts and retrieves an organization", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Acme Corp", slug: "acme", createdAt: now(), updatedAt: now() })
      .returning();

    expect(org).toBeDefined();
    expect(org!.id).toBeDefined();
    expect(org!.name).toBe("Acme Corp");
    expect(org!.slug).toBe("acme");
    expect(org!.createdAt).toBeDefined();
    expect(org!.updatedAt).toBeDefined();
  });

  it("enforces unique slug constraint", async () => {
    const s = db._.fullSchema;
    await db
      .insert(s.organizations)
      .values({ name: "Org 1", slug: "unique-slug", createdAt: now(), updatedAt: now() });

    await expect(
      db
        .insert(s.organizations)
        .values({ name: "Org 2", slug: "unique-slug", createdAt: now(), updatedAt: now() }),
    ).rejects.toThrow();
  });

  it("enforces not-null constraints", async () => {
    const s = db._.fullSchema;
    await expect(
      db.insert(s.organizations).values({
        name: null as unknown as string,
        slug: "test",
        createdAt: now(),
        updatedAt: now(),
      }),
    ).rejects.toThrow();
  });

  it("generates UUID by default", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "UUID Test", slug: "uuid-test", createdAt: now(), updatedAt: now() })
      .returning();

    expect(org!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("sets default timestamps", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({
        name: "Timestamp Test",
        slug: "timestamp-test",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(org!.createdAt).toBeDefined();
    expect(org!.updatedAt).toBeDefined();
  });

  it("updates organization", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Original", slug: "original", createdAt: now(), updatedAt: now() })
      .returning();

    const [updated] = await db
      .update(s.organizations)
      .set({ name: "Updated", updatedAt: now() })
      .where(eq(s.organizations.id, org!.id))
      .returning();

    expect(updated!.name).toBe("Updated");
  });

  it("deletes organization", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "To Delete", slug: "to-delete", createdAt: now(), updatedAt: now() })
      .returning();

    await db.delete(s.organizations).where(eq(s.organizations.id, org!.id));

    const [found] = await db.select().from(s.organizations).where(eq(s.organizations.id, org!.id));

    expect(found).toBeUndefined();
  });
});

describe("organization_members table schema", () => {
  it("inserts a member with valid org and user IDs", async () => {
    const s = db._.fullSchema;
    const user = await createTestUser("user-123");
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Member Test Org", slug: "member-test", createdAt: now(), updatedAt: now() })
      .returning();

    const [member] = await db
      .insert(s.organizationMembers)
      .values({
        organizationId: org!.id,
        userId: user.id,
        role: "owner",
        createdAt: now(),
      })
      .returning();

    expect(member).toBeDefined();
    expect(member!.organizationId).toBe(org!.id);
    expect(member!.userId).toBe(user.id);
    expect(member!.role).toBe("owner");
  });

  it("cascades delete when organization is deleted", async () => {
    const s = db._.fullSchema;
    const user = await createTestUser("user-456");
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Cascade Test", slug: "cascade-test", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.organizationMembers).values({
      organizationId: org!.id,
      userId: user.id,
      role: "admin",
      createdAt: now(),
    });

    await db.delete(s.organizations).where(eq(s.organizations.id, org!.id));

    const members = await db
      .select()
      .from(s.organizationMembers)
      .where(eq(s.organizationMembers.organizationId, org!.id));

    expect(members.length).toBe(0);
  });
});

describe("api_keys table schema", () => {
  it("inserts an API key with all fields", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "API Key Test", slug: "api-key-test", createdAt: now(), updatedAt: now() })
      .returning();

    const [key] = await db
      .insert(s.apiKeys)
      .values({
        organizationId: org!.id,
        name: "Production Key",
        keyPrefix: fakeApiKeyPrefix("abc123"),
        keyHash: "hash-of-key",
        scopes: JSON.stringify(["send", "read"]),
        createdAt: now(),
      })
      .returning();

    expect(key).toBeDefined();
    expect(key!.name).toBe("Production Key");
    expect(key!.keyPrefix).toBe(fakeApiKeyPrefix("abc123"));
    expect(key!.scopes).toBe(JSON.stringify(["send", "read"]));
    expect(key!.environment).toBe("live");
    expect(key!.revokedAt).toBeNull();
  });

  it("enforces unique key hash", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Hash Test", slug: "hash-test", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.apiKeys).values({
      organizationId: org!.id,
      name: "Key 1",
      keyPrefix: fakeApiKeyPrefix("a"),
      keyHash: "same-hash",
      createdAt: now(),
    });

    await expect(
      db.insert(s.apiKeys).values({
        organizationId: org!.id,
        name: "Key 2",
        keyPrefix: fakeApiKeyPrefix("b"),
        keyHash: "same-hash",
        createdAt: now(),
      }),
    ).rejects.toThrow();
  });

  it("defaults scopes to [send]", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({
        name: "Default Scopes",
        slug: "default-scopes",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    const [key] = await db
      .insert(s.apiKeys)
      .values({
        organizationId: org!.id,
        name: "No Scopes Key",
        keyPrefix: fakeApiKeyPrefix("c"),
        keyHash: "hash-c",
        createdAt: now(),
      })
      .returning();

    expect(key!.scopes).toBe(JSON.stringify(["send"]));
  });
});

describe("enums", () => {
  it("valid provider_health_status enum values", async () => {
    const s = db._.fullSchema;
    const [pc] = await db
      .insert(s.providerCatalog)
      .values({ slug: "test-provider", displayName: "Test Provider", createdAt: now() })
      .returning();

    const values = ["healthy", "degraded", "down"];
    for (const status of values) {
      const [org] = await db
        .insert(s.organizations)
        .values({
          name: `Enum Test ${status}`,
          slug: `enum-${status}`,
          createdAt: now(),
          updatedAt: now(),
        })
        .returning();

      const [ep] = await db
        .insert(s.emailProviders)
        .values({
          organizationId: org!.id,
          providerId: pc!.id,
          displayName: `Provider ${status}`,
          encryptedCredentials: "encrypted",
          createdAt: now(),
          updatedAt: now(),
        })
        .returning();

      await db
        .insert(s.providerHealth)
        .values({
          emailProviderId: ep!.id,
          status,
          updatedAt: now(),
        })
        .returning();
    }

    const health = await db.select().from(s.providerHealth);
    expect(health.length).toBe(3);
  });
});
