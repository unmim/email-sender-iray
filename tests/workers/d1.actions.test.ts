import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq, and, desc } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { buildActionContainsFilter } from "@/actions/audit-logs/filter";
import { fakeApiKeyPrefix } from "../helpers/fake-keys";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Test Org",
  slug: "test-org-actions",
  createdAt: now,
  updatedAt: now,
};

const TEST_USER = {
  id: "user_action_001",
  name: "Action User",
  email: "action@test.com",
  emailVerified: false,
  role: "user",
  banned: false,
  createdAt: now,
  updatedAt: now,
};

describe("Action Functions — DB Layer", () => {
  beforeAll(async () => {
    db = getDb();
  });

  beforeEach(async () => {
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

  // ─── Organization CRUD ────────────────────────────────────────────────

  describe("organization operations", () => {
    it("creates an organization with owner membership", async () => {
      await db.insert(schema.user).values(TEST_USER);

      const orgId = crypto.randomUUID();
      await db.insert(schema.organizations).values({
        id: orgId,
        name: "New Org",
        slug: "new-org",
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(schema.organizationMembers).values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        userId: TEST_USER.id,
        role: "owner",
        createdAt: now,
      });

      const [org] = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, orgId));
      const [member] = await db
        .select()
        .from(schema.organizationMembers)
        .where(eq(schema.organizationMembers.organizationId, orgId));

      expect(org).toBeDefined();
      expect(org!.name).toBe("New Org");
      expect(member!.role).toBe("owner");
    });

    it("lists organizations for a user via join", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.insert(schema.organizationMembers).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        userId: TEST_USER.id,
        role: "member",
        createdAt: now,
      });

      const results = await db
        .select({
          id: schema.organizations.id,
          name: schema.organizations.name,
          slug: schema.organizations.slug,
          role: schema.organizationMembers.role,
        })
        .from(schema.organizations)
        .innerJoin(
          schema.organizationMembers,
          eq(schema.organizations.id, schema.organizationMembers.organizationId),
        )
        .where(eq(schema.organizationMembers.userId, TEST_USER.id));

      expect(results).toHaveLength(1);
      expect(results[0]!.slug).toBe("test-org-actions");
    });

    it("updates organization name", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db
        .update(schema.organizations)
        .set({ name: "Updated Org", updatedAt: now })
        .where(eq(schema.organizations.id, TEST_ORG.id));
      const [org] = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, TEST_ORG.id));
      expect(org!.name).toBe("Updated Org");
    });

    it("deletes organization", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.delete(schema.organizations).where(eq(schema.organizations.id, TEST_ORG.id));
      const result = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, TEST_ORG.id));
      expect(result).toHaveLength(0);
    });
  });

  // ─── API Key Operations ──────────────────────────────────────────────

  describe("api key operations", () => {
    it("creates an API key", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const key = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Production Key",
        environment: "live",
        keyPrefix: fakeApiKeyPrefix("abc"),
        keyHash: "hash_abc123",
        scopes: '["send"]',
        createdAt: now,
      };
      await db.insert(schema.apiKeys).values(key);
      const result = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, key.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.name).toBe("Production Key");
    });

    it("lists API keys for an organization", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (let i = 0; i < 3; i++) {
        await db.insert(schema.apiKeys).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          name: `Key ${i}`,
          environment: "live",
          keyPrefix: fakeApiKeyPrefix(`key${i}`),
          keyHash: `hash_${i}`,
          scopes: '["send"]',
          createdAt: now,
        });
      }
      const results = await db
        .select()
        .from(schema.apiKeys)
        .where(eq(schema.apiKeys.organizationId, TEST_ORG.id));
      expect(results).toHaveLength(3);
    });

    it("revokes an API key (soft delete)", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const key = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Revoke Me",
        environment: "live",
        keyPrefix: fakeApiKeyPrefix("revoke"),
        keyHash: "hash_revoke",
        scopes: '["send"]',
        createdAt: now,
      };
      await db.insert(schema.apiKeys).values(key);
      await db.update(schema.apiKeys).set({ revokedAt: now }).where(eq(schema.apiKeys.id, key.id));
      const [result] = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, key.id));
      expect(result!.revokedAt).toBe(now);
    });
  });

  // ─── Email Message Operations ─────────────────────────────────────────

  describe("email message operations", () => {
    it("creates an email message", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const msg = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "sender@test.com",
        toAddresses: '["recipient@test.com"]',
        subject: "Hello World",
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
      expect(result[0]!.subject).toBe("Hello World");
    });

    it("lists email messages with pagination", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (let i = 0; i < 10; i++) {
        await db.insert(schema.emailMessages).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          fromAddress: "sender@test.com",
          toAddresses: '["r@test.com"]',
          subject: `Message ${i}`,
          status: "queued",
          isTest: false,
          attemptCount: 0,
          totalCostMicros: "0",
          createdAt: now,
        });
      }
      const results = await db
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.organizationId, TEST_ORG.id))
        .orderBy(desc(schema.emailMessages.createdAt))
        .limit(5)
        .offset(0);
      expect(results).toHaveLength(5);
    });

    it("filters email messages by status", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.insert(schema.emailMessages).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "s@test.com",
        toAddresses: '["r@test.com"]',
        subject: "Queued",
        status: "queued",
        isTest: false,
        attemptCount: 0,
        totalCostMicros: "0",
        createdAt: now,
      });
      await db.insert(schema.emailMessages).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "s@test.com",
        toAddresses: '["r@test.com"]',
        subject: "Delivered",
        status: "delivered",
        isTest: false,
        attemptCount: 1,
        totalCostMicros: "100",
        createdAt: now,
        completedAt: now,
      });
      const results = await db
        .select()
        .from(schema.emailMessages)
        .where(
          and(
            eq(schema.emailMessages.organizationId, TEST_ORG.id),
            eq(schema.emailMessages.status, "queued"),
          ),
        );
      expect(results).toHaveLength(1);
      expect(results[0]!.subject).toBe("Queued");
    });
  });

  // ─── Routing Rule Operations ──────────────────────────────────────────

  describe("routing rule operations", () => {
    it("creates a routing rule", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const rule = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Fallback",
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
        .where(eq(schema.routingRules.id, rule.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.matchType).toBe("all");
    });

    it("lists routing rules for an organization", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (let i = 0; i < 3; i++) {
        await db.insert(schema.routingRules).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          name: `Rule ${i}`,
          matchType: "all",
          providerOrder: "[]",
          priority: 100,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      const results = await db
        .select()
        .from(schema.routingRules)
        .where(eq(schema.routingRules.organizationId, TEST_ORG.id));
      expect(results).toHaveLength(3);
    });
  });

  // ─── Webhook Endpoint Operations ──────────────────────────────────────

  describe("webhook endpoint operations", () => {
    it("creates a webhook endpoint", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const hook = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        url: "https://example.com/hook",
        secret: "webhook_secret",
        subscribedEvents: '["email.delivered", "email.bounced"]',
        isActive: true,
        createdAt: now,
      };
      await db.insert(schema.webhookEndpoints).values(hook);
      const result = await db
        .select()
        .from(schema.webhookEndpoints)
        .where(eq(schema.webhookEndpoints.id, hook.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.url).toBe("https://example.com/hook");
    });

    it("lists webhook endpoints for an organization", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (let i = 0; i < 2; i++) {
        await db.insert(schema.webhookEndpoints).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          url: `https://example.com/hook${i}`,
          secret: `secret${i}`,
          subscribedEvents: "[]",
          isActive: true,
          createdAt: now,
        });
      }
      const results = await db
        .select()
        .from(schema.webhookEndpoints)
        .where(eq(schema.webhookEndpoints.organizationId, TEST_ORG.id));
      expect(results).toHaveLength(2);
    });
  });

  // ─── Suppression Operations ───────────────────────────────────────────

  describe("suppression operations", () => {
    it("creates a suppression", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const supp = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        emailAddress: "bounce@test.com",
        reason: "bounced",
        createdAt: now,
      };
      await db.insert(schema.suppressions).values(supp);
      const result = await db
        .select()
        .from(schema.suppressions)
        .where(eq(schema.suppressions.id, supp.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.reason).toBe("bounced");
    });

    it("filters suppressions by reason", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.insert(schema.suppressions).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        emailAddress: "a@test.com",
        reason: "bounced",
        createdAt: now,
      });
      await db.insert(schema.suppressions).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        emailAddress: "b@test.com",
        reason: "complained",
        createdAt: now,
      });
      const results = await db
        .select()
        .from(schema.suppressions)
        .where(
          and(
            eq(schema.suppressions.organizationId, TEST_ORG.id),
            eq(schema.suppressions.reason, "bounced"),
          ),
        );
      expect(results).toHaveLength(1);
      expect(results[0]!.emailAddress).toBe("a@test.com");
    });
  });

  // ─── Audit Log Operations ─────────────────────────────────────────────

  describe("audit log operations", () => {
    it("creates an audit log", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const log = {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        actorType: "user",
        action: "routing_rule.created",
        targetType: "routing_rule",
        targetId: crypto.randomUUID(),
        metadata: '{"name":"Test Rule"}',
        ipAddress: "127.0.0.1",
        userAgent: "test-agent",
        createdAt: now,
      };
      await db.insert(schema.auditLogs).values(log);
      const result = await db
        .select()
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.id, log.id));
      expect(result).toHaveLength(1);
      expect(result[0]!.action).toBe("routing_rule.created");
    });

    it("lists audit logs with filtering", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      await db.insert(schema.auditLogs).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        actorType: "user",
        action: "api_key.created",
        targetType: "api_key",
        createdAt: now,
      });
      await db.insert(schema.auditLogs).values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        actorType: "api_key",
        action: "email.sent",
        targetType: "email_message",
        createdAt: now,
      });
      const results = await db
        .select()
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.organizationId, TEST_ORG.id),
            eq(schema.auditLogs.action, "api_key.created"),
          ),
        );
      expect(results).toHaveLength(1);
      expect(results[0]!.actorType).toBe("user");
    });

    it("filters audit logs by an action fragment, not an exact action", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (const action of ["provider.created", "provider.updated", "email.sent"]) {
        await db.insert(schema.auditLogs).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          actorType: "user",
          action,
          targetType: "email_provider",
          createdAt: now,
        });
      }

      const results = await db
        .select()
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.organizationId, TEST_ORG.id),
            buildActionContainsFilter("provider"),
          ),
        );

      expect(results.map((row) => row.action).sort()).toEqual([
        "provider.created",
        "provider.updated",
      ]);
    });

    it("matches an underscore in the search term literally", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (const action of ["api_key.created", "apikey.created", "apiXkey.created"]) {
        await db.insert(schema.auditLogs).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          actorType: "user",
          action,
          targetType: "api_key",
          createdAt: now,
        });
      }

      const results = await db
        .select()
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.organizationId, TEST_ORG.id),
            buildActionContainsFilter("api_key"),
          ),
        );

      expect(results.map((row) => row.action)).toEqual(["api_key.created"]);
    });

    it("does not let a percent sign in the search term act as a wildcard", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (const action of ["email.sent", "email.percent%done"]) {
        await db.insert(schema.auditLogs).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          actorType: "user",
          action,
          targetType: "email_message",
          createdAt: now,
        });
      }

      const results = await db
        .select()
        .from(schema.auditLogs)
        .where(
          and(eq(schema.auditLogs.organizationId, TEST_ORG.id), buildActionContainsFilter("%")),
        );

      expect(results.map((row) => row.action)).toEqual(["email.percent%done"]);
    });
  });

  // ─── Transaction Operations ──────────────────────────────────────────

  describe("atomic batch operations", () => {
    it("commits a D1 batch atomically", async () => {
      await db.insert(schema.user).values(TEST_USER);
      await db.insert(schema.organizations).values(TEST_ORG);
      const orgId = crypto.randomUUID();

      await db.batch([
        db.insert(schema.organizations).values({
          id: orgId,
          name: "Batch Org",
          slug: "batch-org",
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(schema.organizationMembers).values({
          id: crypto.randomUUID(),
          organizationId: orgId,
          userId: TEST_USER.id,
          role: "owner",
          createdAt: now,
        }),
      ]);

      const [org] = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, orgId));
      const [member] = await db
        .select()
        .from(schema.organizationMembers)
        .where(eq(schema.organizationMembers.organizationId, orgId));

      expect(org).toBeDefined();
      expect(org!.name).toBe("Batch Org");
      expect(member).toBeDefined();
      expect(member!.role).toBe("owner");
    });

    it("rolls back a D1 batch on statement failure (unique constraint)", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const orgId = crypto.randomUUID();
      const memberId = crypto.randomUUID();

      // Second statement violates the unique(organization_id, user_id) constraint.
      await expect(
        db.batch([
          db.insert(schema.organizations).values({
            id: orgId,
            name: "Should Rollback",
            slug: "should-rollback",
            createdAt: now,
            updatedAt: now,
          }),
          db.insert(schema.organizationMembers).values({
            id: memberId,
            organizationId: orgId,
            userId: "non-existent-user-for-fk",
            role: "owner",
            createdAt: now,
          }),
        ]),
      ).rejects.toThrow();

      // The batch is atomic: the org insert must have been rolled back too.
      const result = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, orgId));
      expect(result).toHaveLength(0);
    });
  });

  // ─── Aggregate Queries ───────────────────────────────────────────────

  describe("aggregate queries", () => {
    it("counts email messages per status", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      for (let i = 0; i < 5; i++) {
        await db.insert(schema.emailMessages).values({
          id: crypto.randomUUID(),
          organizationId: TEST_ORG.id,
          fromAddress: "s@test.com",
          toAddresses: '["r@test.com"]',
          subject: `Msg ${i}`,
          status: i < 3 ? "queued" : "delivered",
          isTest: false,
          attemptCount: 0,
          totalCostMicros: "0",
          createdAt: now,
        });
      }

      const queued = await db
        .select()
        .from(schema.emailMessages)
        .where(
          and(
            eq(schema.emailMessages.organizationId, TEST_ORG.id),
            eq(schema.emailMessages.status, "queued"),
          ),
        );
      const delivered = await db
        .select()
        .from(schema.emailMessages)
        .where(
          and(
            eq(schema.emailMessages.organizationId, TEST_ORG.id),
            eq(schema.emailMessages.status, "delivered"),
          ),
        );
      expect(queued).toHaveLength(3);
      expect(delivered).toHaveLength(2);
    });
  });
});
