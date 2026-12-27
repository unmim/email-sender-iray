import { describe, it, expect, beforeAll } from "vitest";
import { eq, and } from "drizzle-orm";
import { fakeApiKeyPrefix } from "../helpers/fake-keys";
import { createD1Db } from "@/lib/db/d1-client";
import {
  emailProviders,
  apiKeys,
  routingRules,
  webhookEndpoints,
  sendingDomains,
  suppressions,
  organizationInvites,
  organizationMembers,
  usageLedger,
  organizations,
  user,
  providerCatalog,
} from "@/lib/db/schema";
import { env } from "cloudflare:workers";
import type { D1Db } from "@/lib/db/d1-client";

let db: D1Db;

const ORG_A = "org_iso_a";
const ORG_B = "org_iso_b";
const now = new Date().toISOString();

async function seedParents(): Promise<void> {
  await db.insert(organizations).values([
    { id: ORG_A, name: "Org A", slug: "org-iso-a", createdAt: now, updatedAt: now },
    { id: ORG_B, name: "Org B", slug: "org-iso-b", createdAt: now, updatedAt: now },
  ]);

  await db.insert(user).values([
    {
      id: "user_iso_a",
      name: "User A",
      email: "user-a@iso.test",
      emailVerified: true,
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "user_iso_b",
      name: "User B",
      email: "user-b@iso.test",
      emailVerified: true,
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  await db.insert(providerCatalog).values({
    id: "resend",
    slug: "resend",
    displayName: "Resend",
    isActive: true,
    createdAt: now,
  });
}

async function seedRowPairs(): Promise<void> {
  await db.insert(emailProviders).values([
    {
      id: "ep_iso_a",
      organizationId: ORG_A,
      providerId: "resend",
      displayName: "A Resend",
      encryptedCredentials: "{}",
      encryptedWebhookSecret: null,
      encryptionKeyVersion: 1,
      isEnabled: true,
      priority: 100,
      costPerEmailMicros: "0",
      dailyLimit: null,
      monthlyLimit: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "ep_iso_b",
      organizationId: ORG_B,
      providerId: "resend",
      displayName: "B Resend",
      encryptedCredentials: "{}",
      encryptedWebhookSecret: null,
      encryptionKeyVersion: 1,
      isEnabled: true,
      priority: 100,
      costPerEmailMicros: "0",
      dailyLimit: null,
      monthlyLimit: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  await db.insert(apiKeys).values([
    {
      id: "key_iso_a",
      organizationId: ORG_A,
      name: "A Key",
      environment: "live",
      keyPrefix: fakeApiKeyPrefix("iso_a"),
      keyHash: "hash_iso_a",
      scopes: '["send"]',
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now,
    },
    {
      id: "key_iso_b",
      organizationId: ORG_B,
      name: "B Key",
      environment: "live",
      keyPrefix: fakeApiKeyPrefix("iso_b"),
      keyHash: "hash_iso_b",
      scopes: '["send"]',
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now,
    },
  ]);

  await db.insert(routingRules).values([
    {
      id: "rule_iso_a",
      organizationId: ORG_A,
      name: "A Rule",
      matchType: "all",
      matchValue: null,
      providerOrder: "[]",
      priority: 10,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "rule_iso_b",
      organizationId: ORG_B,
      name: "B Rule",
      matchType: "all",
      matchValue: null,
      providerOrder: "[]",
      priority: 10,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  await db.insert(webhookEndpoints).values([
    {
      id: "we_iso_a",
      organizationId: ORG_A,
      url: "https://a.example.test/hook",
      secret: "{}",
      subscribedEvents: "[]",
      isActive: true,
      createdAt: now,
    },
    {
      id: "we_iso_b",
      organizationId: ORG_B,
      url: "https://b.example.test/hook",
      secret: "{}",
      subscribedEvents: "[]",
      isActive: true,
      createdAt: now,
    },
  ]);

  await db.insert(sendingDomains).values([
    { id: "sd_iso_a", organizationId: ORG_A, domain: "a.test", createdAt: now },
    { id: "sd_iso_b", organizationId: ORG_B, domain: "b.test", createdAt: now },
  ]);

  await db.insert(suppressions).values([
    {
      id: "sup_iso_a",
      organizationId: ORG_A,
      emailAddress: "a@bounced.test",
      reason: "hard_bounce",
      sourceProviderId: null,
      sourceEventId: null,
      note: null,
      createdAt: now,
    },
    {
      id: "sup_iso_b",
      organizationId: ORG_B,
      emailAddress: "b@bounced.test",
      reason: "hard_bounce",
      sourceProviderId: null,
      sourceEventId: null,
      note: null,
      createdAt: now,
    },
  ]);

  await db.insert(organizationInvites).values([
    {
      id: "inv_iso_a",
      organizationId: ORG_A,
      email: "invitee-a@test.com",
      role: "member",
      tokenHash: "hash_iso_a",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      acceptedAt: null,
      createdAt: now,
    },
    {
      id: "inv_iso_b",
      organizationId: ORG_B,
      email: "invitee-b@test.com",
      role: "member",
      tokenHash: "hash_iso_b",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      acceptedAt: null,
      createdAt: now,
    },
  ]);
}

describe("tenant isolation of org-scoped mutation predicates (real D1)", () => {
  beforeAll(async () => {
    db = createD1Db(env.DB);
    await seedParents();
    await seedRowPairs();
  });

  it("update scoped by and(id, organizationId) cannot touch another org's row", async () => {
    await db
      .update(emailProviders)
      .set({ displayName: "HIJACKED" })
      .where(and(eq(emailProviders.id, "ep_iso_a"), eq(emailProviders.organizationId, ORG_A)));
    await db
      .update(apiKeys)
      .set({ name: "HIJACKED" })
      .where(and(eq(apiKeys.id, "key_iso_a"), eq(apiKeys.organizationId, ORG_A)));
    await db
      .update(routingRules)
      .set({ name: "HIJACKED" })
      .where(and(eq(routingRules.id, "rule_iso_a"), eq(routingRules.organizationId, ORG_A)));
    await db
      .update(webhookEndpoints)
      .set({ url: "https://attacker.test/hook" })
      .where(and(eq(webhookEndpoints.id, "we_iso_a"), eq(webhookEndpoints.organizationId, ORG_A)));
    await db
      .update(sendingDomains)
      .set({ domain: "hijacked.test" })
      .where(and(eq(sendingDomains.id, "sd_iso_a"), eq(sendingDomains.organizationId, ORG_A)));
    await db
      .update(suppressions)
      .set({ reason: "manual" })
      .where(and(eq(suppressions.id, "sup_iso_a"), eq(suppressions.organizationId, ORG_A)));
    await db
      .update(organizationInvites)
      .set({ role: "owner" })
      .where(
        and(eq(organizationInvites.id, "inv_iso_a"), eq(organizationInvites.organizationId, ORG_A)),
      );

    const [bProvider] = await db
      .select()
      .from(emailProviders)
      .where(eq(emailProviders.id, "ep_iso_b"));
    expect(bProvider?.displayName).toBe("B Resend");
    const [bKey] = await db.select().from(apiKeys).where(eq(apiKeys.id, "key_iso_b"));
    expect(bKey?.name).toBe("B Key");
    const [bRule] = await db.select().from(routingRules).where(eq(routingRules.id, "rule_iso_b"));
    expect(bRule?.name).toBe("B Rule");
    const [bEndpoint] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, "we_iso_b"));
    expect(bEndpoint?.url).toBe("https://b.example.test/hook");
    const [bDomain] = await db
      .select()
      .from(sendingDomains)
      .where(eq(sendingDomains.id, "sd_iso_b"));
    expect(bDomain?.domain).toBe("b.test");
    const [bSuppression] = await db
      .select()
      .from(suppressions)
      .where(eq(suppressions.id, "sup_iso_b"));
    expect(bSuppression?.reason).toBe("hard_bounce");
    const [bInvite] = await db
      .select()
      .from(organizationInvites)
      .where(eq(organizationInvites.id, "inv_iso_b"));
    expect(bInvite?.role).toBe("member");
  });

  it("delete scoped by and(id, organizationId) cannot remove another org's row", async () => {
    await db
      .delete(emailProviders)
      .where(and(eq(emailProviders.id, "ep_iso_a"), eq(emailProviders.organizationId, ORG_A)));
    await db
      .delete(apiKeys)
      .where(and(eq(apiKeys.id, "key_iso_a"), eq(apiKeys.organizationId, ORG_A)));
    await db
      .delete(routingRules)
      .where(and(eq(routingRules.id, "rule_iso_a"), eq(routingRules.organizationId, ORG_A)));
    await db
      .delete(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, "we_iso_a"), eq(webhookEndpoints.organizationId, ORG_A)));
    await db
      .delete(sendingDomains)
      .where(and(eq(sendingDomains.id, "sd_iso_a"), eq(sendingDomains.organizationId, ORG_A)));
    await db
      .delete(suppressions)
      .where(and(eq(suppressions.id, "sup_iso_a"), eq(suppressions.organizationId, ORG_A)));
    await db
      .delete(organizationInvites)
      .where(
        and(eq(organizationInvites.id, "inv_iso_a"), eq(organizationInvites.organizationId, ORG_A)),
      );

    expect(
      await db
        .select({ id: emailProviders.id })
        .from(emailProviders)
        .where(eq(emailProviders.id, "ep_iso_b")),
    ).toHaveLength(1);
    expect(
      await db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.id, "key_iso_b")),
    ).toHaveLength(1);
    expect(
      await db
        .select({ id: routingRules.id })
        .from(routingRules)
        .where(eq(routingRules.id, "rule_iso_b")),
    ).toHaveLength(1);
    expect(
      await db
        .select({ id: webhookEndpoints.id })
        .from(webhookEndpoints)
        .where(eq(webhookEndpoints.id, "we_iso_b")),
    ).toHaveLength(1);
    expect(
      await db
        .select({ id: sendingDomains.id })
        .from(sendingDomains)
        .where(eq(sendingDomains.id, "sd_iso_b")),
    ).toHaveLength(1);
    expect(
      await db
        .select({ id: suppressions.id })
        .from(suppressions)
        .where(eq(suppressions.id, "sup_iso_b")),
    ).toHaveLength(1);
    expect(
      await db
        .select({ id: organizationInvites.id })
        .from(organizationInvites)
        .where(eq(organizationInvites.id, "inv_iso_b")),
    ).toHaveLength(1);
  });

  it("organization_members updates and deletes stay within the caller's organization", async () => {
    await db.insert(organizationMembers).values([
      {
        id: "mem_iso_a",
        organizationId: ORG_A,
        userId: "user_iso_a",
        role: "member",
        createdAt: now,
      },
      {
        id: "mem_iso_b",
        organizationId: ORG_B,
        userId: "user_iso_b",
        role: "member",
        createdAt: now,
      },
    ]);

    await db
      .update(organizationMembers)
      .set({ role: "admin" })
      .where(
        and(eq(organizationMembers.id, "mem_iso_a"), eq(organizationMembers.organizationId, ORG_A)),
      );

    const [bMember] = await db
      .select()
      .from(organizationMembers)
      .where(eq(organizationMembers.id, "mem_iso_b"));
    expect(bMember?.role).toBe("member");

    await db
      .delete(organizationMembers)
      .where(
        and(eq(organizationMembers.id, "mem_iso_a"), eq(organizationMembers.organizationId, ORG_A)),
      );

    expect(
      await db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(eq(organizationMembers.id, "mem_iso_b")),
    ).toHaveLength(1);
  });

  it("usage_ledger admin corrections are keyed by ledger id", async () => {
    await db.insert(usageLedger).values({
      id: "ul_iso_b",
      organizationId: ORG_B,
      periodStart: new Date(Date.UTC(2026, 8, 1)).toISOString(),
      periodEnd: new Date(Date.UTC(2026, 8, 30)).toISOString(),
      emailsSent: 10,
      totalCostMicros: "0",
      planIncludedVolume: 0,
      overageCount: 0,
      overageChargedAt: null,
      paddleTransactionId: null,
      createdAt: now,
      updatedAt: now,
    });

    await db.update(usageLedger).set({ emailsSent: 999 }).where(eq(usageLedger.id, "ul_iso_b"));

    const [row] = await db.select().from(usageLedger).where(eq(usageLedger.id, "ul_iso_b"));
    expect(row?.emailsSent).toBe(999);
  });
});
