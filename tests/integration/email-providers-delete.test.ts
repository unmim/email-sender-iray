import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";

let db: DrizzleD1Database<typeof schema>;

const now = () => new Date().toISOString();

const cleanupOrder = [
  "audit_logs",
  "send_attempts",
  "provider_events",
  "email_messages",
  "provider_health",
  "email_providers",
  "provider_catalog",
  "organizations",
];

beforeAll(() => {
  db = drizzle(env.DB, { schema });
});

beforeEach(async () => {
  for (const table of cleanupOrder) {
    try {
      await env.DB.exec(`DELETE FROM ${table}`);
    } catch {}
  }
});

async function seedProviderWithHistory() {
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: "FK Org", slug: "fk-org", createdAt: now(), updatedAt: now() })
    .returning();
  const [catalog] = await db
    .insert(schema.providerCatalog)
    .values({ slug: "resend", displayName: "Resend", createdAt: now() })
    .returning();
  const [provider] = await db
    .insert(schema.emailProviders)
    .values({
      organizationId: org!.id,
      providerId: catalog!.id,
      displayName: "Resend Prod",
      encryptedCredentials: "enc",
      createdAt: now(),
      updatedAt: now(),
    })
    .returning();
  const [message] = await db
    .insert(schema.emailMessages)
    .values({
      organizationId: org!.id,
      fromAddress: "sender@esiray.test",
      toAddresses: '["recipient@example.com"]',
      subject: "Test",
      status: "all_providers_failed",
      finalProviderId: provider!.id,
      createdAt: now(),
    })
    .returning();
  await db.insert(schema.sendAttempts).values({
    emailMessageId: message!.id,
    emailProviderId: provider!.id,
    attemptNumber: 1,
    status: "failed",
    createdAt: now(),
  });
  return { org, provider, message };
}

describe("email provider deletion (DB-level FK behavior)", () => {
  it("deleting a provider with send history succeeds and nulls the attempt link", async () => {
    const { provider, message } = await seedProviderWithHistory();

    const deleted = await db
      .delete(schema.emailProviders)
      .where(eq(schema.emailProviders.id, provider!.id))
      .returning();

    expect(deleted.length).toBe(1);

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, message!.id));
    expect(attempts.length).toBe(1);
    expect(attempts[0]!.emailProviderId).toBeNull();
  });

  it("deleting a provider nulls final_provider_id on its messages instead of failing", async () => {
    const { provider, message } = await seedProviderWithHistory();

    await db.delete(schema.emailProviders).where(eq(schema.emailProviders.id, provider!.id));

    const [survivor] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, message!.id))
      .limit(1);
    expect(survivor).toBeDefined();
    expect(survivor!.finalProviderId).toBeNull();
  });
});
