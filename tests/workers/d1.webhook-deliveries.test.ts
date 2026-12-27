import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { createD1Db } from "@/lib/db/d1-client";
import { recordWebhookDelivery } from "@/lib/webhooks/delivery-log";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

async function seedOrg(): Promise<schema.Organization> {
  const [org] = await db
    .insert(schema.organizations)
    .values({
      id: crypto.randomUUID(),
      name: "Delivery Log Org",
      slug: `delivery-log-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return org!;
}

async function seedEndpoint(organizationId: string): Promise<schema.WebhookEndpoint> {
  const [endpoint] = await db
    .insert(schema.webhookEndpoints)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      url: "https://hooks.example.com/esiray",
      secret: "encrypted-current-secret",
      subscribedEvents: '["delivered"]',
    })
    .returning();
  return endpoint!;
}

function attemptInput(
  organizationId: string,
  endpointId: string,
  overrides: Partial<Parameters<typeof recordWebhookDelivery>[1]> = {},
): Parameters<typeof recordWebhookDelivery>[1] {
  return {
    organizationId,
    endpointId,
    eventId: "evt_outbound_001",
    eventType: "delivered",
    attempt: 1,
    outcome: "delivered",
    statusCode: 200,
    ...overrides,
  };
}

describe("Webhook delivery log (real D1)", () => {
  beforeAll(() => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM webhook_deliveries");
    await env.DB.exec("DELETE FROM webhook_endpoints");
    await env.DB.exec("DELETE FROM organizations");
  });

  it("persists one row per delivery attempt", async () => {
    const org = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const writeDb = createD1Db(env.DB);

    await recordWebhookDelivery(writeDb, attemptInput(org.id, endpoint.id));
    await recordWebhookDelivery(
      writeDb,
      attemptInput(org.id, endpoint.id, { attempt: 2, outcome: "retried", statusCode: 503 }),
    );
    await recordWebhookDelivery(
      writeDb,
      attemptInput(org.id, endpoint.id, {
        attempt: 3,
        outcome: "skipped",
        statusCode: null,
        error: "endpoint_inactive",
      }),
    );

    const rows = await db
      .select()
      .from(schema.webhookDeliveries)
      .orderBy(schema.webhookDeliveries.attempt);

    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.attempt)).toEqual([1, 2, 3]);
    expect(rows.map((row) => row.outcome)).toEqual(["delivered", "retried", "skipped"]);
    expect(rows[0]).toMatchObject({
      organizationId: org.id,
      endpointId: endpoint.id,
      eventId: "evt_outbound_001",
      eventType: "delivered",
      statusCode: 200,
      error: null,
    });
    expect(rows[2]).toMatchObject({ statusCode: null, error: "endpoint_inactive" });
  });

  it("ignores a repeated attempt for the same endpoint and event", async () => {
    const org = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const writeDb = createD1Db(env.DB);

    await recordWebhookDelivery(writeDb, attemptInput(org.id, endpoint.id));
    await recordWebhookDelivery(
      writeDb,
      attemptInput(org.id, endpoint.id, { outcome: "retried", statusCode: 500 }),
    );

    const rows = await db.select().from(schema.webhookDeliveries);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: "delivered", statusCode: 200 });
  });

  it("keeps attempts for different events independent", async () => {
    const org = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const writeDb = createD1Db(env.DB);

    await recordWebhookDelivery(writeDb, attemptInput(org.id, endpoint.id));
    await recordWebhookDelivery(
      writeDb,
      attemptInput(org.id, endpoint.id, { eventId: "evt_outbound_002" }),
    );

    const rows = await db.select().from(schema.webhookDeliveries);
    expect(rows).toHaveLength(2);
  });

  it("does not fail the delivery when the endpoint disappeared before the log write", async () => {
    const org = await seedOrg();
    const writeDb = createD1Db(env.DB);

    await expect(
      recordWebhookDelivery(writeDb, attemptInput(org.id, crypto.randomUUID())),
    ).resolves.toBeUndefined();

    const rows = await db.select().from(schema.webhookDeliveries);
    expect(rows).toHaveLength(0);
  });

  it("deletes attempt rows with the endpoint", async () => {
    const org = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const writeDb = createD1Db(env.DB);
    await recordWebhookDelivery(writeDb, attemptInput(org.id, endpoint.id));

    await db.delete(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.id, endpoint.id));

    const rows = await db.select().from(schema.webhookDeliveries);
    expect(rows).toHaveLength(0);
  });

  it("scopes reads by organization and endpoint", async () => {
    const org = await seedOrg();
    const otherOrg = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const secondEndpoint = await seedEndpoint(org.id);
    const foreignEndpoint = await seedEndpoint(otherOrg.id);
    const writeDb = createD1Db(env.DB);

    await recordWebhookDelivery(writeDb, attemptInput(org.id, endpoint.id));
    await recordWebhookDelivery(writeDb, attemptInput(org.id, secondEndpoint.id));
    await recordWebhookDelivery(writeDb, attemptInput(otherOrg.id, foreignEndpoint.id));

    const orgRows = await db
      .select({ endpointId: schema.webhookDeliveries.endpointId })
      .from(schema.webhookDeliveries)
      .where(eq(schema.webhookDeliveries.organizationId, org.id));
    expect(orgRows.map((row) => row.endpointId).sort()).toEqual(
      [endpoint.id, secondEndpoint.id].sort(),
    );

    const endpointRows = await db
      .select({ eventId: schema.webhookDeliveries.eventId })
      .from(schema.webhookDeliveries)
      .where(
        and(
          eq(schema.webhookDeliveries.organizationId, org.id),
          eq(schema.webhookDeliveries.endpointId, secondEndpoint.id),
        ),
      );
    expect(endpointRows).toHaveLength(1);
  });

  it("stores the previous secret and its grace expiry on the endpoint", async () => {
    const org = await seedOrg();
    const endpoint = await seedEndpoint(org.id);
    const expiresAt = "2026-11-06T12:00:00.000Z";

    await db
      .update(schema.webhookEndpoints)
      .set({
        secret: "encrypted-new-secret",
        previousSecret: endpoint.secret,
        previousSecretExpiresAt: expiresAt,
      })
      .where(eq(schema.webhookEndpoints.id, endpoint.id));

    const [stored] = await db
      .select()
      .from(schema.webhookEndpoints)
      .where(eq(schema.webhookEndpoints.id, endpoint.id));

    expect(stored).toMatchObject({
      secret: "encrypted-new-secret",
      previousSecret: endpoint.secret,
      previousSecretExpiresAt: expiresAt,
    });
  });
});
