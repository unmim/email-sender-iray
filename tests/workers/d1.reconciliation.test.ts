import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { initEncryption, encrypt } from "@/lib/encryption";
import { reconcilePendingMessages } from "@/lib/reconciliation/resolve";
import { buildProviderQuotaWindows, reserveProviderQuota } from "@/lib/provider-quota";
import { fakeResendApiKey } from "../helpers/fake-keys";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Reconciliation Org",
  slug: "reconciliation-org",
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

const PROVIDER_ID = "ep-0000-0000-0000-0000000000a1";

function resendProbeResponse(lastEvent: string): Response {
  return new Response(JSON.stringify({ id: "msg_probe_1", last_event: lastEvent }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Reconciliation (real D1)", () => {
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
    await env.DB.exec("DELETE FROM usage_ledger");
    await env.DB.exec("DELETE FROM rate_limits");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    vi.unstubAllGlobals();
  });

  async function seedPendingMessage(options: {
    totalCostMicros: string;
    isTest?: boolean;
    providerMessageId?: string | null;
  }): Promise<string> {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values(RESEND_CATALOG);

    const encryptedCreds = await encrypt(
      JSON.stringify({ api_key: fakeResendApiKey("reconciliation") }),
    );
    await db.insert(schema.emailProviders).values({
      id: PROVIDER_ID,
      organizationId: TEST_ORG.id,
      providerId: RESEND_CATALOG.id,
      displayName: "Resend",
      encryptedCredentials: encryptedCreds,
      isEnabled: true,
      priority: 100,
      costOverrideMicros: null,
      createdAt: now,
      updatedAt: now,
    });

    const messageId = crypto.randomUUID();
    await db.insert(schema.emailMessages).values({
      id: messageId,
      organizationId: TEST_ORG.id,
      fromAddress: "sender@example.com",
      toAddresses: JSON.stringify(["recipient@example.com"]),
      subject: "Weekly digest",
      htmlBody: "<p>Body</p>",
      status: "pending_reconciliation",
      isTest: options.isTest ?? false,
      attemptCount: 1,
      totalCostMicros: options.totalCostMicros,
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    });

    await db.insert(schema.sendAttempts).values({
      id: crypto.randomUUID(),
      emailMessageId: messageId,
      emailProviderId: PROVIDER_ID,
      attemptNumber: 1,
      status: "timeout",
      providerMessageId:
        options.providerMessageId === undefined ? "msg_probe_1" : options.providerMessageId,
      errorCode: "TIMEOUT",
      costMicros: options.totalCostMicros,
      createdAt: now,
    });

    return messageId;
  }

  it("counts a probe-resolved delivery with the cost stored on the message", async () => {
    const messageId = await seedPendingMessage({ totalCostMicros: "400" });
    const fetchMock = vi.fn().mockResolvedValue(resendProbeResponse("delivered"));
    vi.stubGlobal("fetch", fetchMock);

    const summary = await reconcilePendingMessages(db, Date.now());

    expect(summary.probeResolved).toBe(1);

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("delivered");

    const usage = await db.select().from(schema.usageLedger);
    expect(usage).toHaveLength(1);
    expect(usage[0]!.emailsSent).toBe(1);
    expect(usage[0]!.totalCostMicros).toBe("400");
  });

  it("does not count a probe-resolved test send", async () => {
    const messageId = await seedPendingMessage({ totalCostMicros: "400", isTest: true });
    const fetchMock = vi.fn().mockResolvedValue(resendProbeResponse("delivered"));
    vi.stubGlobal("fetch", fetchMock);

    const summary = await reconcilePendingMessages(db, Date.now());

    expect(summary.probeResolved).toBe(1);

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("delivered");

    const usage = await db.select().from(schema.usageLedger);
    expect(usage).toHaveLength(0);
  });

  it("leaves a bounced probe resolution uncounted", async () => {
    const messageId = await seedPendingMessage({ totalCostMicros: "400" });
    const fetchMock = vi.fn().mockResolvedValue(resendProbeResponse("bounced"));
    vi.stubGlobal("fetch", fetchMock);

    const summary = await reconcilePendingMessages(db, Date.now());

    expect(summary.probeResolved).toBe(1);

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("bounced");

    const usage = await db.select().from(schema.usageLedger);
    expect(usage).toHaveLength(0);
  });

  it("does not consume a second quota unit when a re-issue resolves the message", async () => {
    await seedPendingMessage({ totalCostMicros: "400", providerMessageId: null });
    const windows = buildProviderQuotaWindows({
      organizationId: TEST_ORG.id,
      providerId: PROVIDER_ID,
      dailyLimit: 10,
      monthlyLimit: null,
    });
    await reserveProviderQuota(db, windows);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "msg_reissued_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const summary = await reconcilePendingMessages(db, Date.now());

    expect(summary.reissued).toBe(1);
    const [counter] = await db
      .select()
      .from(schema.rateLimits)
      .where(eq(schema.rateLimits.key, windows.day!.key));
    expect(counter!.count).toBe(1);
  });

  it("does not double-count the cost when a re-issue resolves the message", async () => {
    const messageId = await seedPendingMessage({
      totalCostMicros: "400",
      providerMessageId: null,
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "msg_reissued_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const summary = await reconcilePendingMessages(db, Date.now());

    expect(summary.reissued).toBe(1);

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("delivered");
    expect(message!.totalCostMicros).toBe("400");

    const usage = await db.select().from(schema.usageLedger);
    expect(usage).toHaveLength(1);
    expect(usage[0]!.emailsSent).toBe(1);
    expect(usage[0]!.totalCostMicros).toBe("400");
  });
});
