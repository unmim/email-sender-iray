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

async function createTestProviderCatalog(id: string, slug: string) {
  const s = db._.fullSchema;
  const [pc] = await db
    .insert(s.providerCatalog)
    .values({ id, slug, displayName: slug, createdAt: now() })
    .returning();
  return pc!;
}

describe("organization actions (DB-level)", () => {
  it("create: inserts org and owner member sequentially", async () => {
    const s = db._.fullSchema;
    const user = await createTestUser("user-create-test");

    const [org] = await db
      .insert(s.organizations)
      .values({ name: "New Org", slug: "new-org", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.organizationMembers).values({
      organizationId: org!.id,
      userId: user.id,
      role: "owner",
      createdAt: now(),
    });

    expect(org).toBeDefined();
    expect(org!.name).toBe("New Org");
    expect(org!.slug).toBe("new-org");

    const members = await db
      .select()
      .from(s.organizationMembers)
      .where(eq(s.organizationMembers.organizationId, org!.id));

    expect(members.length).toBe(1);
    expect(members[0]!.role).toBe("owner");
  });

  it("get: retrieves org by slug", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Get Org", slug: "get-org", createdAt: now(), updatedAt: now() })
      .returning();

    const [found] = await db
      .select()
      .from(s.organizations)
      .where(eq(s.organizations.slug, "get-org"));

    expect(found).toBeDefined();
    expect(found!.id).toBe(org!.id);
  });

  it("list: retrieves orgs for user via join", async () => {
    const s = db._.fullSchema;
    const user = await createTestUser("user-list-test");

    const [org1] = await db
      .insert(s.organizations)
      .values({ name: "Org 1", slug: "list-org-1", createdAt: now(), updatedAt: now() })
      .returning();

    const [org2] = await db
      .insert(s.organizations)
      .values({ name: "Org 2", slug: "list-org-2", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.organizationMembers).values([
      { organizationId: org1!.id, userId: user.id, role: "owner", createdAt: now() },
      { organizationId: org2!.id, userId: user.id, role: "admin", createdAt: now() },
    ]);

    const results = await db
      .select({
        id: s.organizations.id,
        name: s.organizations.name,
        slug: s.organizations.slug,
        role: s.organizationMembers.role,
      })
      .from(s.organizations)
      .innerJoin(
        s.organizationMembers,
        eq(s.organizations.id, s.organizationMembers.organizationId),
      )
      .where(eq(s.organizationMembers.userId, user.id));

    expect(results.length).toBe(2);
    expect(results.map((r) => r.slug).sort()).toEqual(["list-org-1", "list-org-2"]);
  });

  it("update: updates org name", async () => {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Old Name", slug: "update-org", createdAt: now(), updatedAt: now() })
      .returning();

    const [updated] = await db
      .update(s.organizations)
      .set({ name: "New Name", updatedAt: now() })
      .where(eq(s.organizations.id, org!.id))
      .returning();

    expect(updated!.name).toBe("New Name");
  });

  it("update: checks slug uniqueness", async () => {
    const s = db._.fullSchema;
    await db
      .insert(s.organizations)
      .values({ name: "Org A", slug: "duplicate-slug", createdAt: now(), updatedAt: now() });

    const [existing] = await db
      .select({ id: s.organizations.id })
      .from(s.organizations)
      .where(eq(s.organizations.slug, "duplicate-slug"));

    expect(existing).toBeDefined();

    const [found] = await db
      .select({ id: s.organizations.id })
      .from(s.organizations)
      .where(eq(s.organizations.slug, "unique-slug"));

    expect(found).toBeUndefined();
  });

  it("delete: removes org and cascades to members", async () => {
    const s = db._.fullSchema;
    const user = await createTestUser("user-delete-test");
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Delete Org", slug: "delete-org", createdAt: now(), updatedAt: now() })
      .returning();

    await db.insert(s.organizationMembers).values({
      organizationId: org!.id,
      userId: user.id,
      role: "owner",
      createdAt: now(),
    });

    await db.delete(s.organizations).where(eq(s.organizations.id, org!.id));

    const [foundOrg] = await db
      .select()
      .from(s.organizations)
      .where(eq(s.organizations.id, org!.id));

    const foundMembers = await db
      .select()
      .from(s.organizationMembers)
      .where(eq(s.organizationMembers.organizationId, org!.id));

    expect(foundOrg).toBeUndefined();
    expect(foundMembers.length).toBe(0);
  });
});

describe("api-keys actions (DB-level)", () => {
  async function createTestOrg() {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "API Key Org", slug: "api-key-org", createdAt: now(), updatedAt: now() })
      .returning();
    return org!;
  }

  it("create: inserts API key with hash", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const keyPrefix = fakeApiKeyPrefix("abc123");
    const keyHash = "sha256-hash-value";

    const [key] = await db
      .insert(s.apiKeys)
      .values({
        organizationId: org.id,
        name: "Production Key",
        keyPrefix,
        keyHash,
        scopes: JSON.stringify(["send"]),
        createdAt: now(),
      })
      .returning();

    expect(key).toBeDefined();
    expect(key!.keyPrefix).toBe(keyPrefix);
    expect(key!.keyHash).toBe(keyHash);
    expect(key!.environment).toBe("live");
    expect(key!.revokedAt).toBeNull();
  });

  it("revoke: sets revokedAt timestamp", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();

    const [key] = await db
      .insert(s.apiKeys)
      .values({
        organizationId: org.id,
        name: "Revoke Test",
        keyPrefix: fakeApiKeyPrefix("revoke"),
        keyHash: "revoke-hash",
        createdAt: now(),
      })
      .returning();

    const [revoked] = await db
      .update(s.apiKeys)
      .set({ revokedAt: now() })
      .where(eq(s.apiKeys.id, key!.id))
      .returning();

    expect(revoked!.revokedAt).toBeDefined();
  });

  it("list: retrieves keys for organization", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();

    await db.insert(s.apiKeys).values([
      {
        organizationId: org.id,
        name: "Key 1",
        keyPrefix: fakeApiKeyPrefix("k1"),
        keyHash: "hash-k1",
        createdAt: now(),
      },
      {
        organizationId: org.id,
        name: "Key 2",
        keyPrefix: fakeApiKeyPrefix("k2"),
        keyHash: "hash-k2",
        createdAt: now(),
      },
    ]);

    const keys = await db.select().from(s.apiKeys).where(eq(s.apiKeys.organizationId, org.id));

    expect(keys.length).toBe(2);
  });
});

describe("email-providers actions (DB-level)", () => {
  async function createTestOrg() {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Provider Org", slug: "provider-org", createdAt: now(), updatedAt: now() })
      .returning();
    return org!;
  }

  async function createTestProvider() {
    return createTestProviderCatalog("00000000-0000-0000-0000-000000000001", "sendgrid");
  }

  it("create: inserts provider with health record sequentially", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const pc = await createTestProvider();

    const [ep] = await db
      .insert(s.emailProviders)
      .values({
        organizationId: org.id,
        providerId: pc.id,
        displayName: "SendGrid",
        encryptedCredentials: "encrypted:sendgrid-creds",
        isEnabled: true,
        priority: 100,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    await db.insert(s.providerHealth).values({
      emailProviderId: ep!.id,
      updatedAt: now(),
    });

    expect(ep).toBeDefined();
    expect(ep!.displayName).toBe("SendGrid");

    const [health] = await db
      .select()
      .from(s.providerHealth)
      .where(eq(s.providerHealth.emailProviderId, ep!.id));

    expect(health).toBeDefined();
    expect(health!.status).toBe("healthy");
    expect(health!.consecutiveFailures).toBe(0);
  });

  it("update: toggles provider enabled state", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const pc = await createTestProvider();

    const [ep] = await db
      .insert(s.emailProviders)
      .values({
        organizationId: org.id,
        providerId: pc.id,
        displayName: "Toggle Provider",
        encryptedCredentials: "encrypted",
        isEnabled: true,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    const [updated] = await db
      .update(s.emailProviders)
      .set({ isEnabled: false, updatedAt: now() })
      .where(eq(s.emailProviders.id, ep!.id))
      .returning();

    expect(updated!.isEnabled).toBe(false);
  });
});

describe("suppressions actions (DB-level)", () => {
  async function createTestOrg() {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({
        name: "Suppression Org",
        slug: "suppression-org",
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();
    return org!;
  }

  it("create and retrieve suppression", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [sup] = await db
      .insert(s.suppressions)
      .values({
        organizationId: org.id,
        emailAddress: "blocked@example.com",
        reason: "bounced",
        createdAt: now(),
      })
      .returning();

    expect(sup).toBeDefined();
    expect(sup!.emailAddress).toBe("blocked@example.com");
    expect(sup!.reason).toBe("bounced");
  });

  it("list suppressions for organization", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    await db.insert(s.suppressions).values([
      { organizationId: org.id, emailAddress: "a@test.com", reason: "bounced", createdAt: now() },
      {
        organizationId: org.id,
        emailAddress: "b@test.com",
        reason: "complained",
        createdAt: now(),
      },
    ]);

    const results = await db
      .select()
      .from(s.suppressions)
      .where(eq(s.suppressions.organizationId, org.id));

    expect(results.length).toBe(2);
  });
});

describe("webhook-endpoints actions (DB-level)", () => {
  async function createTestOrg() {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Webhook Org", slug: "webhook-org", createdAt: now(), updatedAt: now() })
      .returning();
    return org!;
  }

  it("create and retrieve webhook endpoint", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [endpoint] = await db
      .insert(s.webhookEndpoints)
      .values({
        organizationId: org.id,
        url: "https://example.com/webhook",
        subscribedEvents: JSON.stringify(["delivered", "bounced"]),
        secret: "webhook-secret",
        createdAt: now(),
      })
      .returning();

    expect(endpoint).toBeDefined();
    expect(endpoint!.url).toBe("https://example.com/webhook");
    expect(endpoint!.subscribedEvents).toBe(JSON.stringify(["delivered", "bounced"]));
    expect(endpoint!.isActive).toBe(true);
  });

  it("update webhook endpoint", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [ep] = await db
      .insert(s.webhookEndpoints)
      .values({
        organizationId: org.id,
        url: "https://old.com/webhook",
        subscribedEvents: JSON.stringify(["delivered"]),
        secret: "old-secret",
        createdAt: now(),
      })
      .returning();

    const [updated] = await db
      .update(s.webhookEndpoints)
      .set({ url: "https://new.com/webhook" })
      .where(eq(s.webhookEndpoints.id, ep!.id))
      .returning();

    expect(updated!.url).toBe("https://new.com/webhook");
  });

  it("delete webhook endpoint", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [ep] = await db
      .insert(s.webhookEndpoints)
      .values({
        organizationId: org.id,
        url: "https://delete.com/webhook",
        subscribedEvents: JSON.stringify([]),
        secret: "del-secret",
        createdAt: now(),
      })
      .returning();

    await db.delete(s.webhookEndpoints).where(eq(s.webhookEndpoints.id, ep!.id));

    const [found] = await db
      .select()
      .from(s.webhookEndpoints)
      .where(eq(s.webhookEndpoints.id, ep!.id));

    expect(found).toBeUndefined();
  });
});

describe("routing-rules actions (DB-level)", () => {
  async function createTestOrg() {
    const s = db._.fullSchema;
    const [org] = await db
      .insert(s.organizations)
      .values({ name: "Routing Org", slug: "routing-org", createdAt: now(), updatedAt: now() })
      .returning();
    return org!;
  }

  it("create and retrieve routing rule", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [rule] = await db
      .insert(s.routingRules)
      .values({
        organizationId: org.id,
        name: "Domain Rule",
        matchType: "domain",
        matchValue: "test.com",
        priority: 100,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    expect(rule).toBeDefined();
    expect(rule!.name).toBe("Domain Rule");
    expect(rule!.matchType).toBe("domain");
    expect(rule!.isActive).toBe(true);
  });

  it("update routing rule priority", async () => {
    const s = db._.fullSchema;
    const org = await createTestOrg();
    const [rule] = await db
      .insert(s.routingRules)
      .values({
        organizationId: org.id,
        name: "Priority Rule",
        matchType: "all",
        matchValue: "*",
        priority: 100,
        createdAt: now(),
        updatedAt: now(),
      })
      .returning();

    const [updated] = await db
      .update(s.routingRules)
      .set({ priority: 50 })
      .where(eq(s.routingRules.id, rule!.id))
      .returning();

    expect(updated!.priority).toBe(50);
  });
});
