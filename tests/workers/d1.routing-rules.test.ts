import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { initEncryption, encrypt } from "@/lib/encryption";
import { processMessage } from "@/lib/send-engine";
import { resolveRouting } from "@/lib/routing";
import { fakeBrevoApiKey, fakeResendApiKey } from "../helpers/fake-keys";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Routing Org",
  slug: "routing-org",
  createdAt: now,
  updatedAt: now,
};

const RESEND_CATALOG = {
  id: "00000000-0000-0000-0000-0000000000aa",
  slug: "resend",
  displayName: "Resend",
  baseCostPerEmailMicros: "400",
  capabilities: JSON.stringify({}),
  isActive: true,
  createdAt: now,
};

const BREVO_CATALOG = {
  id: "00000000-0000-0000-0000-0000000000bb",
  slug: "brevo",
  displayName: "Brevo",
  baseCostPerEmailMicros: "250",
  capabilities: JSON.stringify({}),
  isActive: true,
  createdAt: now,
};

describe("Routing rules (resolveRouting + send engine, real D1)", () => {
  beforeAll(async () => {
    db = getDb();
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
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
    vi.unstubAllGlobals();
  });

  /**
   * Seeds the org, the Resend + Brevo catalogs and one provider per catalog.
   * Brevo has priority 10, Resend has priority 20, so the fallback order is
   * Brevo first — routing rules that pick Resend visibly override priority.
   */
  async function seedProviders() {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values(RESEND_CATALOG);
    await db.insert(schema.providerCatalog).values(BREVO_CATALOG);
    await db.insert(schema.sendingDomains).values([
      {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        domain: "esiray.test",
        createdAt: now,
      },
      {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        domain: "unrouted.com",
        createdAt: now,
      },
      {
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        domain: "mail.esiray.test",
        createdAt: now,
      },
    ]);

    const [resendEp] = await db
      .insert(schema.emailProviders)
      .values({
        id: "ep-0000-0000-0000-000000000001",
        organizationId: TEST_ORG.id,
        providerId: RESEND_CATALOG.id,
        displayName: "Resend Prod",
        encryptedCredentials: await encrypt(
          JSON.stringify({ api_key: fakeResendApiKey("routing") }),
        ),
        isEnabled: true,
        priority: 20,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [brevoEp] = await db
      .insert(schema.emailProviders)
      .values({
        id: "ep-0000-0000-0000-000000000002",
        organizationId: TEST_ORG.id,
        providerId: BREVO_CATALOG.id,
        displayName: "Brevo Prod",
        encryptedCredentials: await encrypt(
          JSON.stringify({ api_key: fakeBrevoApiKey("routing") }),
        ),
        isEnabled: true,
        priority: 10,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(schema.providerHealth).values([
      {
        emailProviderId: resendEp!.id,
        status: "healthy",
        consecutiveFailures: 0,
        updatedAt: now,
      },
      {
        emailProviderId: brevoEp!.id,
        status: "healthy",
        consecutiveFailures: 0,
        updatedAt: now,
      },
    ]);

    return { resendEp: resendEp!, brevoEp: brevoEp! };
  }

  async function openCircuit(emailProviderId: string) {
    await db
      .update(schema.providerHealth)
      .set({
        status: "down",
        consecutiveFailures: 5,
        circuitOpenUntil: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        updatedAt: now,
      })
      .where(eq(schema.providerHealth.emailProviderId, emailProviderId));
  }

  async function createRule(overrides: Record<string, unknown> = {}) {
    const [rule] = await db
      .insert(schema.routingRules)
      .values({
        organizationId: TEST_ORG.id,
        name: "Test rule",
        matchType: "all",
        matchValue: null,
        providerOrder: "[]",
        priority: 100,
        isActive: true,
        createdAt: now,
        updatedAt: now,
        ...overrides,
      })
      .returning();
    return rule!;
  }

  async function createQueuedMessage(overrides: Record<string, unknown> = {}) {
    const [msg] = await db
      .insert(schema.emailMessages)
      .values({
        organizationId: TEST_ORG.id,
        fromAddress: "sender@esiray.test",
        toAddresses: JSON.stringify(["delivered@resend.dev"]),
        subject: "Routing Test",
        htmlBody: "<h1>Hello</h1>",
        status: "queued",
        metadata: "{}",
        ...overrides,
      })
      .returning();
    return msg!;
  }

  function stubResendSuccess() {
    return vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }

  function stubBrevoSuccess() {
    return vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messageId: "<brevo_msg_1@smtp-relay.mailin.fr>" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }

  async function getAttemptsForMessage(messageId: string) {
    return db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, messageId));
  }

  async function getUsageForOrg() {
    return db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
  }

  it("sends through the domain rule's provider instead of the priority winner", async () => {
    const { resendEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage();
    const fetchMock = stubResendSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerSlug).toBe("resend");
    expect(result.providerId).toBe(resendEp.id);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.resend.com/emails");

    const attempts = await getAttemptsForMessage(msg.id);
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.emailProviderId).toBe(resendEp.id);
    expect(attempts[0]!.status).toBe("success");

    const usage = await getUsageForOrg();
    expect(usage.length).toBe(1);
    expect(usage[0]!.emailsSent).toBe(1);
    expect(usage[0]!.totalCostMicros).toBe("400");
  });

  it("falls back to priority order when no rule matches the message", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage({
      fromAddress: "sender@unrouted.com",
    });
    const fetchMock = stubBrevoSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerSlug).toBe("brevo");
    expect(result.providerId).toBe(brevoEp.id);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.brevo.com/v3/smtp/email");

    const attempts = await getAttemptsForMessage(msg.id);
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.emailProviderId).toBe(brevoEp.id);

    const usage = await getUsageForOrg();
    expect(usage[0]!.totalCostMicros).toBe("250");
  });

  it("returns the providers in the order the matching rule lists them", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend, then Brevo",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id, brevoEp.id]),
      priority: 1,
    });

    const providers = await resolveRouting(TEST_ORG.id, {
      fromAddress: "sender@esiray.test",
      tag: null,
    });

    expect(providers.map((p) => p.id)).toEqual([resendEp.id, brevoEp.id]);
  });

  it("sends through the first provider listed in the matching rule", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend, then Brevo",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id, brevoEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage();
    const fetchMock = stubResendSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe(resendEp.id);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://api.resend.com/emails");

    const attempts = await getAttemptsForMessage(msg.id);
    expect(attempts.map((a) => a.emailProviderId)).toEqual([resendEp.id]);
  });

  it("falls over to the next provider in the rule's order", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend, then Brevo",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id, brevoEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("upstream error", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messageId: "<brevo_msg_1@smtp-relay.mailin.fr>" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe(brevoEp.id);

    const attempts = await getAttemptsForMessage(msg.id);
    expect(attempts.map((a) => a.emailProviderId)).toEqual([resendEp.id, brevoEp.id]);
  });

  it("sends through the tag rule's provider when the tag matches", async () => {
    const { resendEp } = await seedProviders();
    await createRule({
      name: "Newsletter → Resend",
      matchType: "tag",
      matchValue: "newsletter",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage({
      fromAddress: "sender@unrouted.com",
      tag: "newsletter",
    });
    const fetchMock = stubResendSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerSlug).toBe("resend");
    expect(result.providerId).toBe(resendEp.id);
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://api.resend.com/emails");
  });

  it("uses only the first matching rule, ordered by rule priority", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 10,
    });
    await createRule({
      name: "Everything → Brevo",
      matchType: "all",
      providerOrder: JSON.stringify([brevoEp.id]),
      priority: 20,
    });

    const domainMatch = await resolveRouting(TEST_ORG.id, {
      fromAddress: "sender@esiray.test",
      tag: null,
    });
    expect(domainMatch.map((p) => p.id)).toEqual([resendEp.id]);

    const allMatch = await resolveRouting(TEST_ORG.id, {
      fromAddress: "sender@unrouted.com",
      tag: null,
    });
    expect(allMatch.map((p) => p.id)).toEqual([brevoEp.id]);
  });

  it("matches domain rules case-insensitively and only on exact domains", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend",
      matchType: "domain",
      matchValue: "ESIRAY.TEST",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 1,
    });

    const matching = await resolveRouting(TEST_ORG.id, {
      fromAddress: "sender@esiray.test",
      tag: null,
    });
    expect(matching.map((p) => p.id)).toEqual([resendEp.id]);

    const subdomain = await resolveRouting(TEST_ORG.id, {
      fromAddress: "sender@mail.esiray.test",
      tag: null,
    });
    expect(subdomain.map((p) => p.id)).toEqual([brevoEp.id, resendEp.id]);
  });

  it("ignores inactive routing rules", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await createRule({
      name: "esiray.test → Resend (disabled)",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id]),
      priority: 1,
      isActive: false,
    });
    const msg = await createQueuedMessage();
    const fetchMock = stubBrevoSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerSlug).toBe("brevo");
    expect(result.providerId).toBe(brevoEp.id);
  });

  it("never routes to disabled providers, even when a rule lists them", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await db
      .update(schema.emailProviders)
      .set({ isEnabled: false })
      .where(eq(schema.emailProviders.id, resendEp.id));
    await createRule({
      name: "esiray.test → Resend",
      matchType: "domain",
      matchValue: "esiray.test",
      providerOrder: JSON.stringify([resendEp.id, brevoEp.id]),
      priority: 1,
    });
    const msg = await createQueuedMessage();
    const fetchMock = stubBrevoSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe(brevoEp.id);
  });

  it("skips providers with an open circuit and fails when none remain", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await db
      .update(schema.emailProviders)
      .set({ isEnabled: false })
      .where(eq(schema.emailProviders.id, resendEp.id));
    await openCircuit(brevoEp.id);
    const msg = await createQueuedMessage();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toContain("No email providers available");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the next priority provider when the first has an open circuit", async () => {
    const { resendEp, brevoEp } = await seedProviders();
    await openCircuit(brevoEp.id);
    const msg = await createQueuedMessage();
    const fetchMock = stubResendSuccess();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerId).toBe(resendEp.id);
    expect(result.providerSlug).toBe("resend");
  });
});
