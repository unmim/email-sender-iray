import { env } from "cloudflare:workers";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createD1Db, type D1Db } from "@/lib/db/d1-client";
import { emailProviders, organizations, providerCatalog, providerHealth } from "@/lib/db/schema";

let db: D1Db;

const ORG_ID = "org_d1_client_batch";
const CATALOG_ID = "00000000-0000-0000-0000-0000000000dc";
const now = new Date().toISOString();

describe("D1 client wrapper (real D1)", () => {
  beforeAll(() => {
    db = createD1Db(env.DB);
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM provider_health");
    await env.DB.exec("DELETE FROM email_providers");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    await db.insert(organizations).values({
      id: ORG_ID,
      name: "D1 Client Org",
      slug: "d1-client-org",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(providerCatalog).values({
      id: CATALOG_ID,
      slug: "resend-d1-client",
      displayName: "Resend",
      baseCostPerEmailMicros: "400",
      capabilities: JSON.stringify({}),
      isActive: true,
      createdAt: now,
    });
  });

  it("writes a provider and its health row in one batch", async () => {
    const providerRowId = "ep_d1_client_001";

    await db.batch([
      db.insert(emailProviders).values({
        id: providerRowId,
        organizationId: ORG_ID,
        providerId: CATALOG_ID,
        displayName: "Resend Prod",
        encryptedCredentials: "enc_creds",
        encryptedWebhookSecret: null,
        encryptionKeyVersion: 1,
        isEnabled: true,
        priority: 100,
        costPerEmailMicros: "0",
        costOverrideMicros: null,
        dailyLimit: null,
        monthlyLimit: null,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(providerHealth).values({
        id: "ph_d1_client_001",
        emailProviderId: providerRowId,
        status: "healthy",
        consecutiveFailures: 0,
        lastFailureAt: null,
        lastSuccessAt: null,
        circuitOpenUntil: null,
        updatedAt: now,
      }),
    ]);

    const [provider] = await db
      .select()
      .from(emailProviders)
      .where(eq(emailProviders.id, providerRowId))
      .limit(1);
    expect(provider?.displayName).toBe("Resend Prod");
    expect(provider?.encryptedWebhookSecret).toBeNull();

    const [health] = await db
      .select()
      .from(providerHealth)
      .where(eq(providerHealth.emailProviderId, providerRowId))
      .limit(1);
    expect(health?.status).toBe("healthy");
  });

  it("stores Date timestamp parameters as ISO strings", async () => {
    const providerRowId = "ep_d1_client_dates";
    const createdAt = new Date("2026-12-03T10:00:00.000Z");
    const row = {
      id: providerRowId,
      organizationId: ORG_ID,
      providerId: CATALOG_ID,
      displayName: "Resend Dates",
      encryptedCredentials: "enc_creds",
      encryptionKeyVersion: 1,
      isEnabled: true,
      priority: 100,
      costPerEmailMicros: "0",
      createdAt,
      updatedAt: createdAt,
    } as unknown as typeof emailProviders.$inferInsert;

    await db.insert(emailProviders).values(row);

    const [provider] = await db
      .select()
      .from(emailProviders)
      .where(eq(emailProviders.id, providerRowId))
      .limit(1);
    expect(provider?.createdAt).toBe("2026-12-03T10:00:00.000Z");
    expect(provider?.updatedAt).toBe("2026-12-03T10:00:00.000Z");
  });
});
