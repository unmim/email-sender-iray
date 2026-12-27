import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq, and, desc } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { fakeApiKeyPrefix } from "../helpers/fake-keys";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Test Org",
  slug: "test-org",
  createdAt: now,
  updatedAt: now,
};

const TEST_USER = {
  id: "user_test_001",
  name: "Test User",
  email: "test@example.com",
  emailVerified: false,
  role: "user",
  banned: false,
  createdAt: now,
  updatedAt: now,
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("D1 Schema CRUD", () => {
  beforeAll(async () => {
    db = getDb();
  });

  beforeEach(async () => {
    // Clean slate per test
    await env.DB.exec("DELETE FROM audit_logs");
    await env.DB.exec("DELETE FROM suppressions");
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM provider_events");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM provider_health");
    await env.DB.exec("DELETE FROM email_providers");
    await env.DB.exec("DELETE FROM routing_rules");
    await env.DB.exec("DELETE FROM webhook_endpoints");
    await env.DB.exec("DELETE FROM usage_ledger");
    await env.DB.exec("DELETE FROM sending_domains");
    await env.DB.exec("DELETE FROM domain_provider_verifications");
    await env.DB.exec("DELETE FROM api_keys");
    await env.DB.exec("DELETE FROM organization_invites");
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM paddle_events");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    await env.DB.exec('DELETE FROM "user"');
  });

  // ─── User ───────────────────────────────────────────────────────────────

  describe("user", () => {
    it("inserts and retrieves a user", async () => {
      await db.insert(schema.user).values(TEST_USER);
      const result = await db
        .select()
        .from(schema.user)
        .where(eq(schema.user.id, TEST_USER.id))
        .limit(1);
      expect(result[0]).toBeDefined();
      expect(result[0]!.email).toBe("test@example.com");
      expect(result[0]!.name).toBe("Test User");
    });

    it("enforces unique email constraint", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await expect(
        db.insert(schema.user).values({ ...TEST_USER, id: "user_test_002" }),
      ).rejects.toThrow();
    });

    it("updates user fields", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db
        .update(schema.user)
        .set({ name: "Updated Name" })
        .where(eq(schema.user.id, TEST_USER.id));
      const [result] = await db.select().from(schema.user).where(eq(schema.user.id, TEST_USER.id));
      expect(result!.name).toBe("Updated Name");
    });

    it("deletes a user", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.delete(schema.user).where(eq(schema.user.id, TEST_USER.id));
      const result = await db.select().from(schema.user).where(eq(schema.user.id, TEST_USER.id));
      expect(result).toHaveLength(0);
    });
  });

  // ─── Organizations ─────────────────────────────────────────────────────

  describe("organizations", () => {
    it("inserts and retrieves an organization", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const result = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, TEST_ORG.id))
        .limit(1);
      expect(result[0]).toBeDefined();
      expect(result[0]!.slug).toBe("test-org");
    });

    it("enforces unique slug constraint", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await expect(
        db.insert(schema.organizations).values({
          ...TEST_ORG,
          id: crypto.randomUUID(),
        }),
      ).rejects.toThrow();
    });

    it("deletes organization (cascade)", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.delete(schema.organizations).where(eq(schema.organizations.id, TEST_ORG.id));
      const result = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, TEST_ORG.id));
      expect(result).toHaveLength(0);
    });
  });

  // ─── Organization Members ──────────────────────────────────────────────

  describe("organization_members", () => {
    it("inserts and retrieves a member", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.insert(schema.organizations).values(TEST_ORG);
      const member = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        userId: TEST_USER.id,
        role: "owner",
        createdAt: now,
      };
      await db.insert(schema.organizationMembers).values(member);
      const result = await db
        .select()
        .from(schema.organizationMembers)
        .where(eq(schema.organizationMembers.userId, TEST_USER.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.role).toBe("owner");
    });

    it("enforces unique membership constraint", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.insert(schema.organizations).values(TEST_ORG);
      const member = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        userId: TEST_USER.id,
        role: "member",
        createdAt: now,
      };
      await db.insert(schema.organizationMembers).values(member);
      await expect(
        db.insert(schema.organizationMembers).values({
          ...member,
          id: crypto.randomUUID(),
        }),
      ).rejects.toThrow();
    });
  });

  // ─── API Keys ─────────────────────────────────────────────────────────

  describe("api_keys", () => {
    it("inserts and retrieves an API key", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const key = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Test Key",
        environment: "live",
        keyPrefix: fakeApiKeyPrefix("abc"),
        keyHash: "hash_abc123",
        scopes: '["send"]',
        createdAt: now,
      };
      await db.insert(schema.apiKeys).values(key);
      const result = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, key.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.keyHash).toBe("hash_abc123");
    });

    it("enforces unique keyHash constraint", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const key1 = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Key 1",
        environment: "live",
        keyPrefix: fakeApiKeyPrefix("abc"),
        keyHash: "hash_unique",
        scopes: '["send"]',
        createdAt: now,
      };
      const key2 = {
        ...key1,
        id: crypto.randomUUID(),
        name: "Key 2",
      };
      await db.insert(schema.apiKeys).values(key1);
      await expect(db.insert(schema.apiKeys).values(key2)).rejects.toThrow();
    });

    it("soft-deletes (sets revokedAt)", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const key = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Revoke Me",
        environment: "live",
        keyPrefix: fakeApiKeyPrefix("xyz"),
        keyHash: "hash_xyz",
        scopes: '["send"]',
        createdAt: now,
      };
      await db.insert(schema.apiKeys).values(key);
      await db.update(schema.apiKeys).set({ revokedAt: now }).where(eq(schema.apiKeys.id, key.id));
      const [result] = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, key.id));
      expect(result!.revokedAt).toBe(now);
    });
  });

  // ─── Email Messages ────────────────────────────────────────────────────

  describe("email_messages", () => {
    it("inserts and retrieves an email message", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const msg = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "from@test.com",
        toAddresses: '["to@test.com"]',
        subject: "Test Subject",
        status: "queued",
        isTest: false,
        attemptCount: 0,
        totalCostMicros: "0",
        createdAt: now,
      };
      await db.insert(schema.emailMessages).values(msg);
      const result = await db
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.id, msg.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.subject).toBe("Test Subject");
      expect(result[0]!.status).toBe("queued");
    });

    it("updates email message status", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const msg = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "from@test.com",
        toAddresses: '["to@test.com"]',
        subject: "Update Me",
        status: "queued",
        isTest: false,
        attemptCount: 0,
        totalCostMicros: "0",
        createdAt: now,
      };
      await db.insert(schema.emailMessages).values(msg);
      await db
        .update(schema.emailMessages)
        .set({ status: "delivered", completedAt: now })
        .where(eq(schema.emailMessages.id, msg.id));
      const [result] = await db
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.id, msg.id));
      expect(result!.status).toBe("delivered");
      expect(result!.completedAt).toBe(now);
    });
  });

  // ─── Send Attempts ─────────────────────────────────────────────────────

  describe("send_attempts", () => {
    it("inserts and retrieves a send attempt", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const msgId = crypto.randomUUID();
      await db.insert(schema.emailMessages).values({
        id: msgId,
        organizationId: TEST_ORG.id,
        fromAddress: "from@test.com",
        toAddresses: '["to@test.com"]',
        subject: "Attempt Test",
        status: "sending",
        isTest: false,
        attemptCount: 1,
        totalCostMicros: "0",
        createdAt: now,
      });
      const providerId = crypto.randomUUID();
      await db.insert(schema.providerCatalog).values({
        id: providerId,
        slug: "test-provider",
        displayName: "Test Provider",
        createdAt: now,
      });
      await db.insert(schema.emailProviders).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        providerId: providerId,
        displayName: "My Provider",
        encryptedCredentials: "encrypted",
        encryptionKeyVersion: 1,
        isEnabled: true,
        priority: 100,
        costPerEmailMicros: "0",
        createdAt: now,
        updatedAt: now,
      });
      const attempt = {
        id: crypto.randomUUID(),
        emailMessageId: msgId,
        emailProviderId: (await db.select().from(schema.emailProviders))[0]!.id,
        attemptNumber: 1,
        status: "success",
        createdAt: now,
      };
      await db.insert(schema.sendAttempts).values(attempt);
      const result = await db
        .select()
        .from(schema.sendAttempts)
        .where(eq(schema.sendAttempts.emailMessageId, msgId));
      expect(result).toHaveLength(1);
      expect(result[0]!.status).toBe("success");
    });
  });

  // ─── Plans ─────────────────────────────────────────────────────────────

  describe("plans", () => {
    it("inserts and retrieves a plan", async () => {
      const plan = {
        id: crypto.randomUUID(),
        slug: "free",
        name: "Free Plan",
        priceMicros: "0",
        includedVolume: 1000,
        overagePricePerEmailMicros: "0",
        features: "{}",
        isActive: true,
        createdAt: now,
      };
      await db.insert(schema.plans).values(plan);
      const result = await db.select().from(schema.plans).where(eq(schema.plans.slug, "free"));
      expect(result).toHaveLength(1);
      expect(result[0]!.name).toBe("Free Plan");
    });
  });

  // ─── Subscriptions ────────────────────────────────────────────────────

  describe("subscriptions", () => {
    it("inserts and retrieves a subscription", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const planId = crypto.randomUUID();
      await db.insert(schema.plans).values({
        id: planId,
        slug: "pro",
        name: "Pro Plan",
        priceMicros: "1000000",
        includedVolume: 10000,
        createdAt: now,
      });
      const sub = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        paddleSubscriptionId: "sub_123",
        paddleCustomerId: "cust_123",
        planId: planId,
        includedVolume: 10000,
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.subscriptions).values(sub);
      const result = await db
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.status).toBe("active");
    });

    it("allows an organization to have no subscription (free tier)", async () => {
      // The subscription is optional: nothing in the schema (NOT NULL / FK from
      // organizations) forces a row to exist. getSubscription() must therefore
      // return null for a valid member with no subscription, not throw 404.
      await db.insert(schema.organizations).values(TEST_ORG);

      const result = await db
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.organizationId, TEST_ORG.id));

      expect(result).toHaveLength(0);
    });
  });

  // ─── Routing Rules ────────────────────────────────────────────────────

  describe("routing_rules", () => {
    it("inserts and retrieves a routing rule", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const rule = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Default Route",
        matchType: "all",
        matchValue: null,
        providerOrder: "[]",
        priority: 100,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.routingRules).values(rule);
      const result = await db
        .select()
        .from(schema.routingRules)
        .where(eq(schema.routingRules.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.name).toBe("Default Route");
    });
  });

  // ─── Webhook Endpoints ────────────────────────────────────────────────

  describe("webhook_endpoints", () => {
    it("inserts and retrieves a webhook endpoint", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const hook = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        url: "https://example.com/webhook",
        secret: "secret123",
        subscribedEvents: '["email.delivered"]',
        isActive: true,
        createdAt: now,
      };
      await db.insert(schema.webhookEndpoints).values(hook);
      const result = await db
        .select()
        .from(schema.webhookEndpoints)
        .where(eq(schema.webhookEndpoints.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.url).toBe("https://example.com/webhook");
    });
  });

  // ─── Audit Logs ───────────────────────────────────────────────────────

  describe("audit_logs", () => {
    it("inserts and retrieves an audit log", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const log = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        actorType: "user",
        action: "api_key.created",
        targetType: "api_key",
        targetId: crypto.randomUUID(),
        metadata: "{}",
        createdAt: now,
      };
      await db.insert(schema.auditLogs).values(log);
      const result = await db
        .select()
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.action).toBe("api_key.created");
    });
  });

  // ─── Suppressions ─────────────────────────────────────────────────────

  describe("suppressions", () => {
    it("inserts and retrieves a suppression", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const supp = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        emailAddress: "bounced@test.com",
        reason: "bounced",
        createdAt: now,
      };
      await db.insert(schema.suppressions).values(supp);
      const result = await db
        .select()
        .from(schema.suppressions)
        .where(eq(schema.suppressions.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.reason).toBe("bounced");
    });
  });

  // ─── Sending Domains ──────────────────────────────────────────────────

  describe("sending_domains", () => {
    it("inserts and retrieves a sending domain", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const domain = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        domain: "mail.example.com",
        createdAt: now,
      };
      await db.insert(schema.sendingDomains).values(domain);
      const result = await db
        .select()
        .from(schema.sendingDomains)
        .where(eq(schema.sendingDomains.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.domain).toBe("mail.example.com");
    });
  });

  // ─── Paddle Events ────────────────────────────────────────────────────

  describe("paddle_events", () => {
    it("inserts and retrieves a paddle event", async () => {
      const event = {
        id: crypto.randomUUID(),
        paddleEventId: "evt_test_123",
        eventType: "subscription.created",
        organizationId: null,
        occurredAt: now,
        rawPayload: "{}",
        status: "received",
        receivedAt: now,
      };
      await db.insert(schema.paddleEvents).values(event);
      const result = await db
        .select()
        .from(schema.paddleEvents)
        .where(eq(schema.paddleEvents.paddleEventId, "evt_test_123"));
      expect(result).toHaveLength(1);
      expect(result[0]!.eventType).toBe("subscription.created");
    });
  });

  // ─── Usage Ledger ─────────────────────────────────────────────────────

  describe("usage_ledger", () => {
    it("inserts and retrieves usage ledger entry", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const entry = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        emailsSent: 500,
        totalCostMicros: "100000",
        planIncludedVolume: 1000,
        overageCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.usageLedger).values(entry);
      const result = await db
        .select()
        .from(schema.usageLedger)
        .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.emailsSent).toBe(500);
    });
  });

  // ─── Provider Catalog ─────────────────────────────────────────────────

  describe("provider_catalog", () => {
    it("inserts and retrieves a provider catalog entry", async () => {
      const provider = {
        id: crypto.randomUUID(),
        slug: "resend",
        displayName: "Resend",
        iconUrl: null,
        baseCostPerEmailMicros: "0",
        capabilities: "{}",
        isActive: true,
        createdAt: now,
      };
      await db.insert(schema.providerCatalog).values(provider);
      const result = await db
        .select()
        .from(schema.providerCatalog)
        .where(eq(schema.providerCatalog.slug, "resend"));
      expect(result).toHaveLength(1);
      expect(result[0]!.displayName).toBe("Resend");
    });
  });

  // ─── Cross-table joins ────────────────────────────────────────────────

  describe("cross-table queries", () => {
    it("joins organization with members", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.insert(schema.organizationMembers).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        userId: TEST_USER.id,
        role: "owner",
        createdAt: now,
      });

      const result = await db
        .select({
          orgName: schema.organizations.name,
          memberRole: schema.organizationMembers.role,
        })
        .from(schema.organizations)
        .innerJoin(
          schema.organizationMembers,
          eq(schema.organizations.id, schema.organizationMembers.organizationId),
        )
        .where(eq(schema.organizationMembers.userId, TEST_USER.id));

      expect(result).toHaveLength(1);
      expect(result[0]!.orgName).toBe("Test Org");
      expect(result[0]!.memberRole).toBe("owner");
    });

    it("joins email messages with send attempts", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const msgId = crypto.randomUUID();
      await db.insert(schema.emailMessages).values({
        id: msgId,
        organizationId: TEST_ORG.id,
        fromAddress: "from@test.com",
        toAddresses: '["to@test.com"]',
        subject: "Join Test",
        status: "delivered",
        isTest: false,
        attemptCount: 1,
        totalCostMicros: "0",
        createdAt: now,
      });
      const providerId = crypto.randomUUID();
      await db.insert(schema.providerCatalog).values({
        id: providerId,
        slug: "join-provider",
        displayName: "Join Provider",
        createdAt: now,
      });
      const epId = crypto.randomUUID();
      await db.insert(schema.emailProviders).values({
        id: epId,
        organizationId: TEST_ORG.id,
        providerId: providerId,
        displayName: "Join EP",
        encryptedCredentials: "enc",
        encryptionKeyVersion: 1,
        isEnabled: true,
        priority: 100,
        costPerEmailMicros: "0",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.sendAttempts).values({
        id: crypto.randomUUID(),
        emailMessageId: msgId,
        emailProviderId: epId,
        attemptNumber: 1,
        status: "success",
        createdAt: now,
      });

      const result = await db
        .select({
          subject: schema.emailMessages.subject,
          attemptStatus: schema.sendAttempts.status,
        })
        .from(schema.emailMessages)
        .innerJoin(
          schema.sendAttempts,
          eq(schema.emailMessages.id, schema.sendAttempts.emailMessageId),
        )
        .where(eq(schema.emailMessages.id, msgId));

      expect(result).toHaveLength(1);
      expect(result[0]!.subject).toBe("Join Test");
      expect(result[0]!.attemptStatus).toBe("success");
    });
  });
});
