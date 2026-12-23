import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  applyProviderMessageOutcomeInternal,
  createProviderEventInternal,
  createSuppressionInternal,
  incrementUsageInternal,
  markProviderEventFanoutSentInternal,
  markProviderEventStateAppliedInternal,
  resolvePendingMessageDeliveryInternal,
} from "@/lib/services/db";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();
const OCCURRED_AT = "2026-09-18T10:30:00.000Z";

interface Fixture {
  organizationId: string;
  messageId: string;
  attemptId: string;
}

async function seedFixture(): Promise<Fixture> {
  const organizationId = crypto.randomUUID();
  await db.insert(schema.organizations).values({
    id: organizationId,
    name: "Provider Events Org",
    slug: `provider-events-${organizationId.slice(0, 8)}`,
    createdAt: now,
    updatedAt: now,
  });

  const messageId = crypto.randomUUID();
  await db.insert(schema.emailMessages).values({
    id: messageId,
    organizationId,
    fromAddress: "onboarding@example.com",
    toAddresses: '["delivered@example.com"]',
    subject: "hello world",
    status: "pending_reconciliation",
    totalCostMicros: "400",
    createdAt: now,
  });

  const attemptId = crypto.randomUUID();
  await db.insert(schema.sendAttempts).values({
    id: attemptId,
    emailMessageId: messageId,
    attemptNumber: 1,
    status: "timeout",
    providerMessageId: "56761188-7520-42d8-8898-ff6fc54ce618",
    createdAt: now,
  });

  return { organizationId, messageId, attemptId };
}

function eventInput(
  fixture: Fixture,
  overrides: Partial<Parameters<typeof createProviderEventInternal>[0]> = {},
): Parameters<typeof createProviderEventInternal>[0] {
  return {
    emailMessageId: fixture.messageId,
    sendAttemptId: fixture.attemptId,
    eventType: "delivered",
    occurredAt: OCCURRED_AT,
    rawPayload: "{}",
    recipient: "delivered@example.com",
    ...overrides,
  };
}

/**
 * Writes a provider event exactly as `0023` left the pre-migration rows:
 * no recipient, no provider event id, a `legacy:<id>` dedupe key and both
 * processing markers backfilled from `created_at`.
 */
async function insertLegacyEvent(fixture: Fixture, eventType: string): Promise<string> {
  const legacyId = crypto.randomUUID();
  await db.insert(schema.providerEvents).values({
    id: legacyId,
    emailMessageId: fixture.messageId,
    sendAttemptId: fixture.attemptId,
    eventType,
    occurredAt: OCCURRED_AT,
    recipient: "",
    providerEventId: "",
    dedupeKey: `legacy:${legacyId}`,
    stateAppliedAt: now,
    fanoutSentAt: now,
    createdAt: now,
  });
  return legacyId;
}

describe("Provider event dedupe (real D1)", () => {
  beforeAll(() => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM provider_events");
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM organizations");
  });

  it("records a replayed delivery once and returns the stored event", async () => {
    const fixture = await seedFixture();

    const first = await createProviderEventInternal(eventInput(fixture));
    const replay = await createProviderEventInternal(eventInput(fixture));

    expect(first.inserted).toBe(true);
    expect(replay.inserted).toBe(false);
    expect(replay.event.id).toBe(first.event.id);

    const rows = await db.select().from(schema.providerEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      emailMessageId: fixture.messageId,
      sendAttemptId: fixture.attemptId,
      eventType: "delivered",
      recipient: "delivered@example.com",
      occurredAt: OCCURRED_AT,
    });
  });

  it("keeps two recipients of the same event at the same instant apart", async () => {
    const fixture = await seedFixture();

    const alice = await createProviderEventInternal(
      eventInput(fixture, { recipient: "alice@example.com" }),
    );
    const bob = await createProviderEventInternal(
      eventInput(fixture, { recipient: "  Bob@Example.com " }),
    );

    expect(alice.inserted).toBe(true);
    expect(bob.inserted).toBe(true);
    expect(alice.event.dedupeKey).not.toBe(bob.event.dedupeKey);

    const rows = await db.select().from(schema.providerEvents);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.recipient).sort()).toEqual([
      "alice@example.com",
      "bob@example.com",
    ]);
  });

  it("keeps two events of one recipient apart when the provider supplies an id", async () => {
    const fixture = await seedFixture();

    const first = await createProviderEventInternal(
      eventInput(fixture, { providerEventId: "sg_event_001" }),
    );
    const second = await createProviderEventInternal(
      eventInput(fixture, { providerEventId: "sg_event_002" }),
    );
    const replay = await createProviderEventInternal(
      eventInput(fixture, {
        providerEventId: "sg_event_001",
        occurredAt: "2026-09-18T10:31:00.000Z",
      }),
    );

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(true);
    expect(replay.inserted).toBe(false);
    expect(replay.event.id).toBe(first.event.id);

    const rows = await db.select().from(schema.providerEvents);
    expect(rows).toHaveLength(2);
  });

  it("records one row when two deliveries of the same event are claimed concurrently", async () => {
    const fixture = await seedFixture();

    const [first, second] = await Promise.all([
      createProviderEventInternal(eventInput(fixture)),
      createProviderEventInternal(eventInput(fixture)),
    ]);

    expect([first.inserted, second.inserted].filter(Boolean)).toHaveLength(1);
    expect(first.event.id).toBe(second.event.id);

    const rows = await db.select({ id: schema.providerEvents.id }).from(schema.providerEvents);
    expect(rows).toHaveLength(1);
  });

  it("does not let a legacy row block the first deduped event", async () => {
    const fixture = await seedFixture();
    const legacyId = crypto.randomUUID();

    await db.insert(schema.providerEvents).values({
      id: legacyId,
      emailMessageId: fixture.messageId,
      sendAttemptId: fixture.attemptId,
      eventType: "delivered",
      occurredAt: OCCURRED_AT,
      recipient: "",
      providerEventId: "",
      dedupeKey: `legacy:${legacyId}`,
      stateAppliedAt: now,
      fanoutSentAt: now,
      createdAt: now,
    });

    const claim = await createProviderEventInternal(eventInput(fixture));

    expect(claim.inserted).toBe(true);
    expect(claim.event.id).not.toBe(legacyId);

    const rows = await db.select().from(schema.providerEvents);
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row.dedupeKey === `legacy:${legacyId}`)).toBe(true);
  });

  it("reports the stored processing state to a replayed delivery", async () => {
    const fixture = await seedFixture();
    const claim = await createProviderEventInternal(eventInput(fixture));

    await markProviderEventStateAppliedInternal(claim.event.id);

    const halfDone = await createProviderEventInternal(eventInput(fixture));
    expect(halfDone.event.stateAppliedAt).not.toBeNull();
    expect(halfDone.event.fanoutSentAt).toBeNull();

    await markProviderEventFanoutSentInternal(claim.event.id);

    const finished = await createProviderEventInternal(eventInput(fixture));
    expect(finished.event.stateAppliedAt).not.toBeNull();
    expect(finished.event.fanoutSentAt).not.toBeNull();
  });

  it("applies a delivery to a pending message once", async () => {
    const fixture = await seedFixture();

    const first = await resolvePendingMessageDeliveryInternal(fixture.messageId, "delivered", now);
    const replay = await resolvePendingMessageDeliveryInternal(fixture.messageId, "delivered", now);

    expect(first).not.toBeNull();
    expect(replay).toBeNull();

    const [message] = await db
      .select({ status: schema.emailMessages.status })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, fixture.messageId));
    expect(message!.status).toBe("delivered");
  });

  it("never revives a message that already failed", async () => {
    const fixture = await seedFixture();

    const bounced = await applyProviderMessageOutcomeInternal(fixture.messageId, "bounced", now);
    expect(bounced).not.toBeNull();

    const lateDelivery = await applyProviderMessageOutcomeInternal(
      fixture.messageId,
      "delivered",
      now,
    );
    expect(lateDelivery).toBeNull();

    const [message] = await db
      .select({ status: schema.emailMessages.status })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, fixture.messageId));
    expect(message!.status).toBe("bounced");
  });

  it("records a second row when a pre-migration event is replayed", async () => {
    const fixture = await seedFixture();
    const legacyId = await insertLegacyEvent(fixture, "delivered");

    const replay = await createProviderEventInternal(eventInput(fixture));

    expect(replay.inserted).toBe(true);
    expect(replay.event.id).not.toBe(legacyId);

    const rows = await db.select().from(schema.providerEvents);
    expect(rows).toHaveLength(2);
  });

  it("does not book the usage twice when a pre-migration delivery is replayed", async () => {
    const fixture = await seedFixture();
    await insertLegacyEvent(fixture, "delivered");

    const firstClaim = await resolvePendingMessageDeliveryInternal(
      fixture.messageId,
      "delivered",
      now,
    );
    expect(firstClaim).not.toBeNull();
    await incrementUsageInternal(fixture.organizationId, "400", 1);

    const replay = await createProviderEventInternal(eventInput(fixture));
    expect(replay.inserted).toBe(true);

    const secondClaim = await resolvePendingMessageDeliveryInternal(
      fixture.messageId,
      "delivered",
      now,
    );
    expect(secondClaim).toBeNull();

    const ledger = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, fixture.organizationId));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.emailsSent).toBe(1);
  });

  it("does not suppress the recipient twice when a pre-migration bounce is replayed", async () => {
    const fixture = await seedFixture();
    await insertLegacyEvent(fixture, "bounced");

    const first = await createSuppressionInternal({
      organizationId: fixture.organizationId,
      emailAddress: "bounced@example.com",
      reason: "bounced",
    });
    const replay = await createSuppressionInternal({
      organizationId: fixture.organizationId,
      emailAddress: "Bounced@Example.com",
      reason: "bounced",
    });

    expect(first).not.toBeNull();
    expect(replay).toBeNull();

    const rows = await db
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, fixture.organizationId));
    expect(rows).toHaveLength(1);
  });

  it("does not change the status a pre-migration bounce already set", async () => {
    const fixture = await seedFixture();
    await insertLegacyEvent(fixture, "bounced");

    const failed = await applyProviderMessageOutcomeInternal(fixture.messageId, "bounced", now);
    expect(failed).not.toBeNull();

    const replay = await createProviderEventInternal(eventInput(fixture, { eventType: "bounced" }));
    expect(replay.inserted).toBe(true);

    const again = await applyProviderMessageOutcomeInternal(fixture.messageId, "bounced", now);
    expect(again).toBeNull();

    const [message] = await db
      .select({ status: schema.emailMessages.status })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, fixture.messageId));
    expect(message!.status).toBe("bounced");
  });
});
