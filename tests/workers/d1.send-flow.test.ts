import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq, desc } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { initEncryption, encrypt } from "@/lib/encryption";
import { processMessage } from "@/lib/send-engine";
import { createEmailMessageInternal } from "@/lib/services/db";
import { fakeMailgunApiKey, fakeResendApiKey } from "../helpers/fake-keys";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Send Flow Org",
  slug: "send-flow-org",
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

const MAILGUN_CATALOG = {
  id: "00000000-0000-0000-0000-0000000000bb",
  slug: "mailgun",
  displayName: "Mailgun",
  baseCostPerEmailMicros: "800",
  capabilities: JSON.stringify({}),
  isActive: true,
  createdAt: now,
};

describe("Send flow (send-engine + Resend adapter)", () => {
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

  async function setupResendProvider() {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values(RESEND_CATALOG);
    await db.insert(schema.sendingDomains).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      domain: "resend.dev",
      createdAt: now,
    });

    const encryptedCreds = await encrypt(
      JSON.stringify({ api_key: fakeResendApiKey("send-flow") }),
    );
    const [ep] = await db
      .insert(schema.emailProviders)
      .values({
        id: "ep-0000-0000-0000-000000000001",
        organizationId: TEST_ORG.id,
        providerId: RESEND_CATALOG.id,
        displayName: "Resend",
        encryptedCredentials: encryptedCreds,
        isEnabled: true,
        priority: 100,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(schema.providerHealth).values({
      emailProviderId: ep!.id,
      status: "healthy",
      consecutiveFailures: 0,
      updatedAt: now,
    });

    return ep!;
  }

  async function setupMailgunFirstThenResendProvider() {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values([RESEND_CATALOG, MAILGUN_CATALOG]);
    await db.insert(schema.sendingDomains).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      domain: "resend.dev",
      createdAt: now,
    });

    const mailgunCreds = await encrypt(
      JSON.stringify({ api_key: fakeMailgunApiKey("send-flow"), domain: "resend.dev" }),
    );
    const [mailgun] = await db
      .insert(schema.emailProviders)
      .values({
        id: "ep-0000-0000-0000-000000000002",
        organizationId: TEST_ORG.id,
        providerId: MAILGUN_CATALOG.id,
        displayName: "Mailgun",
        encryptedCredentials: mailgunCreds,
        isEnabled: true,
        priority: 100,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const resendCreds = await encrypt(JSON.stringify({ api_key: fakeResendApiKey("send-flow") }));
    const [resend] = await db
      .insert(schema.emailProviders)
      .values({
        id: "ep-0000-0000-0000-000000000001",
        organizationId: TEST_ORG.id,
        providerId: RESEND_CATALOG.id,
        displayName: "Resend",
        encryptedCredentials: resendCreds,
        isEnabled: true,
        priority: 200,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(schema.providerHealth).values([
      {
        emailProviderId: mailgun!.id,
        status: "healthy",
        consecutiveFailures: 0,
        updatedAt: now,
      },
      {
        emailProviderId: resend!.id,
        status: "healthy",
        consecutiveFailures: 0,
        updatedAt: now,
      },
    ]);

    return { mailgun: mailgun!, resend: resend! };
  }

  async function createQueuedMessage(overrides: Record<string, unknown> = {}) {
    const [msg] = await db
      .insert(schema.emailMessages)
      .values({
        organizationId: TEST_ORG.id,
        fromAddress: "onboarding@resend.dev",
        toAddresses: JSON.stringify(["delivered@resend.dev"]),
        subject: "Send Flow Test",
        htmlBody: "<h1>Hello</h1>",
        status: "queued",
        metadata: "{}",
        ...overrides,
      })
      .returning();
    return msg!;
  }

  it("sends successfully and records attempt, health, and usage", async () => {
    const ep = await setupResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.providerSlug).toBe("resend");
    expect(result.providerMessageId).toBe("resend_msg_123");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.resend.com/emails");
    const body = JSON.parse((opts as RequestInit).body as string);
    expect(body.subject).toBe("Send Flow Test");

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("delivered");
    expect(updatedMsg!.finalProviderId).toBe(ep.id);
    expect(updatedMsg!.attemptCount).toBe(1);

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.status).toBe("success");
    expect(attempts[0]!.providerMessageId).toBe("resend_msg_123");
    expect(attempts[0]!.emailProviderId).toBe(ep.id);

    const [health] = await db
      .select()
      .from(schema.providerHealth)
      .where(eq(schema.providerHealth.emailProviderId, ep.id));
    expect(health!.status).toBe("healthy");
    expect(health!.consecutiveFailures).toBe(0);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(1);
    expect(usage[0]!.emailsSent).toBe(1);
    expect(usage[0]!.totalCostMicros).toBe("400");
  });

  it("marks message all_providers_failed when adapter rejects", async () => {
    const ep = await setupResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ name: "validation_error", message: "bad request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("all_providers_failed");

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("all_providers_failed");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.status).toBe("failed");
    expect(attempts[0]!.errorCode).toBe("validation_error");

    const [health] = await db
      .select()
      .from(schema.providerHealth)
      .where(eq(schema.providerHealth.emailProviderId, ep.id));
    expect(health!.consecutiveFailures).toBe(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(0);
  });

  it("skips suppressed recipients", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage();

    await db.insert(schema.suppressions).values({
      organizationId: TEST_ORG.id,
      emailAddress: "delivered@resend.dev",
      reason: "bounced",
      createdAt: now,
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("Suppressed");
    expect(fetchMock).not.toHaveBeenCalled();

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("failed");
  });

  it("rejects an unregistered sender domain before touching any provider", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage({
      fromAddress: "spoof@evil.example",
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("not registered for this organization");
    expect(result.failures?.[0]?.errorCode).toBe("FROM_DOMAIN_NOT_REGISTERED");
    expect(fetchMock).not.toHaveBeenCalled();

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("failed");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.emailProviderId).toBeNull();

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(0);
  });

  it("never double-sends concurrent duplicate processings of the same message", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([processMessage(msg.id), processMessage(msg.id)]);

    const delivered = [first, second].filter((r) => r.status === "delivered");
    expect(delivered).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(1);
    expect(usage[0]!.emailsSent).toBe(1);
  });

  it("marks the message pending_reconciliation without failing over when the provider times out", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage();

    const abortError = new Error("Request to Resend timed out after 10 seconds");
    abortError.name = "AbortError";
    const fetchMock = vi.fn().mockRejectedValue(abortError);
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("pending_reconciliation");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.error).toContain("Send outcome unknown");

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("pending_reconciliation");
    expect(updatedMsg!.finalProviderId).toBeNull();

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.status).toBe("timeout");
    expect(attempts[0]!.errorCode).toBe("TIMEOUT");
    expect(attempts[0]!.providerMessageId).toBeNull();

    const [health] = await db
      .select()
      .from(schema.providerHealth)
      .where(eq(schema.providerHealth.emailProviderId, "ep-0000-0000-0000-000000000001"));
    expect(health!.consecutiveFailures).toBe(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(0);
  });

  it("marks the message pending_reconciliation when the provider response is lost after a possible acceptance", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("pending_reconciliation");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("pending_reconciliation");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.status).toBe("timeout");
    expect(attempts[0]!.errorCode).toBe("REQUEST_FAILED");
  });

  it("marks the message pending_reconciliation when a provider 2xx acceptance cannot be confirmed", async () => {
    const { mailgun } = await setupMailgunFirstThenResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response("<html>upstream error page</html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("pending_reconciliation");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.error).toContain("Send outcome unknown");

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.status).toBe("pending_reconciliation");
    expect(updatedMsg!.finalProviderId).toBeNull();

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.status).toBe("timeout");
    expect(attempts[0]!.errorCode).toBe("INVALID_RESPONSE");
    expect(attempts[0]!.emailProviderId).toBe(mailgun.id);

    const [health] = await db
      .select()
      .from(schema.providerHealth)
      .where(eq(schema.providerHealth.emailProviderId, mailgun.id));
    expect(health!.consecutiveFailures).toBe(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(0);
  });

  it("returns the original message and never re-sends when a retry reuses the idempotency key after an ambiguous outcome", async () => {
    await setupResendProvider();
    const idempotencyKey = `invoice-${crypto.randomUUID()}`;
    const input = {
      organizationId: TEST_ORG.id,
      fromAddress: "onboarding@resend.dev",
      toAddresses: ["delivered@resend.dev"],
      subject: "Idempotent Send",
      htmlBody: "<h1>Hello</h1>",
      idempotencyKey,
    };

    const abortError = new Error("Request to Resend timed out after 10 seconds");
    abortError.name = "AbortError";
    const fetchMock = vi.fn().mockRejectedValue(abortError);
    vi.stubGlobal("fetch", fetchMock);

    const message = await createEmailMessageInternal(input);
    const first = await processMessage(message.id);
    expect(first.status).toBe("pending_reconciliation");

    const retried = await createEmailMessageInternal(input);
    expect(retried.id).toBe(message.id);

    const second = await processMessage(retried.id);
    expect(second.status).toBe("pending_reconciliation");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, message.id));
    expect(attempts.length).toBe(1);
  });

  it("deduplicates concurrent requests that reuse the same idempotency key", async () => {
    await setupResendProvider();
    const idempotencyKey = `campaign-${crypto.randomUUID()}`;
    const input = {
      organizationId: TEST_ORG.id,
      fromAddress: "onboarding@resend.dev",
      toAddresses: ["delivered@resend.dev"],
      subject: "Concurrent Duplicate",
      htmlBody: "<h1>Hello</h1>",
      idempotencyKey,
    };

    const [first, second] = await Promise.all([
      createEmailMessageInternal(input),
      createEmailMessageInternal(input),
    ]);

    expect(first.id).toBe(second.id);

    const rows = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.idempotencyKey, idempotencyKey));
    expect(rows.length).toBe(1);

    const followUp = await createEmailMessageInternal(input);
    expect(followUp.id).toBe(first.id);
  });

  it("does not bill usage for dashboard test sends", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage({ isTest: true });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(0);
  });

  it("records the catalog list price when the connection has no cost override", async () => {
    await setupResendProvider();
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.costMicros).toBe("400");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, msg.id));
    expect(attempts[0]!.costMicros).toBe("400");

    const [updatedMsg] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, msg.id));
    expect(updatedMsg!.totalCostMicros).toBe("400");
  });

  it("uses the per-connection cost override over the catalog list price", async () => {
    const ep = await setupResendProvider();
    await db
      .update(schema.emailProviders)
      .set({ costOverrideMicros: "700" })
      .where(eq(schema.emailProviders.id, ep.id));
    const msg = await createQueuedMessage();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await processMessage(msg.id);

    expect(result.status).toBe("delivered");
    expect(result.costMicros).toBe("700");

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage[0]!.totalCostMicros).toBe("700");
  });

  it("accumulates the ledger cost exactly across sends above 2^32 micros", async () => {
    const ep = await setupResendProvider();
    await db
      .update(schema.emailProviders)
      .set({ costOverrideMicros: "5000000000" })
      .where(eq(schema.emailProviders.id, ep.id));

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "resend_msg_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    for (let index = 0; index < 3; index += 1) {
      const msg = await createQueuedMessage({ subject: `Large Cost ${index}` });
      const result = await processMessage(msg.id);
      expect(result.status).toBe("delivered");
    }

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage.length).toBe(1);
    expect(usage[0]!.emailsSent).toBe(3);
    expect(usage[0]!.totalCostMicros).toBe("15000000000");
  });
});
