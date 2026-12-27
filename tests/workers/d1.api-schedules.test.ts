import { env } from "cloudflare:workers";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { fakeApiKeyPrefix } from "../helpers/fake-keys";
import {
  cancelOneTimeSchedule,
  getOneTimeSchedule,
  listOneTimeSchedules,
} from "@/lib/scheduling/read-one-time-schedules";
import { PlanLimitError } from "@/domain/errors";

let db: DrizzleD1Database<typeof schema>;

const now = new Date().toISOString();
const FIRST_ORG = {
  id: "org_api_schedules_first",
  name: "API Schedule Org One",
  slug: "api-schedule-org-one",
  createdAt: now,
  updatedAt: now,
};
const SECOND_ORG = {
  id: "org_api_schedules_second",
  name: "API Schedule Org Two",
  slug: "api-schedule-org-two",
  createdAt: now,
  updatedAt: now,
};

function futureInstant(offsetHours = 1): string {
  return new Date(Date.now() + offsetHours * 60 * 60 * 1000).toISOString();
}

const SCHEDULED_AT = futureInstant();

function scheduleInput(overrides: Partial<Parameters<typeof createOneTimeSchedule>[0]> = {}) {
  return {
    organizationId: FIRST_ORG.id,
    apiKeyId: "ak_api_schedule_test",
    fromAddress: "sender@example.com",
    toAddresses: ["recipient@example.com"],
    subject: "Scheduled hello",
    htmlBody: "<p>Hello</p>",
    scheduledAt: SCHEDULED_AT,
    ...overrides,
  };
}

async function seedPlansAndSubscriptions(): Promise<void> {
  const seededPlans = new Map<string, schema.Plan>();
  for (const plan of PLANS_SEED) {
    const [row] = await db
      .insert(schema.plans)
      .values({ id: crypto.randomUUID(), ...plan, createdAt: now })
      .returning();
    seededPlans.set(row!.slug, row!);
  }

  const firstPlan = seededPlans.get("free")!;
  await db.insert(schema.subscriptions).values({
    id: crypto.randomUUID(),
    organizationId: FIRST_ORG.id,
    paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
    paddleCustomerId: `cus_${crypto.randomUUID()}`,
    planId: firstPlan.id,
    includedVolume: firstPlan.includedVolume,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });

  const secondPlan = seededPlans.get("free")!;
  await db.insert(schema.subscriptions).values({
    id: crypto.randomUUID(),
    organizationId: SECOND_ORG.id,
    paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
    paddleCustomerId: `cus_${crypto.randomUUID()}`,
    planId: secondPlan.id,
    includedVolume: secondPlan.includedVolume,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
}

describe("public one-time schedule services (real D1)", () => {
  beforeAll(() => {
    db = drizzle(env.DB, { schema });
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM audit_logs");
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM provider_events");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM api_keys");
    await env.DB.exec("DELETE FROM email_schedules");
    await env.DB.exec("DELETE FROM organization_invites");
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM organizations");

    await db.insert(schema.organizations).values([FIRST_ORG, SECOND_ORG]);
    await db.insert(schema.apiKeys).values({
      id: "ak_api_schedule_test",
      organizationId: FIRST_ORG.id,
      name: "API Schedule Test Key",
      environment: "live",
      keyPrefix: fakeApiKeyPrefix("test"),
      keyHash: `hash_${crypto.randomUUID()}`,
      scopes: JSON.stringify(["schedules:read", "schedules:write"]),
      createdAt: now,
    });
    await seedPlansAndSubscriptions();
  });

  it("creates a scheduled message and replays the same idempotency key", async () => {
    const first = await createOneTimeSchedule(scheduleInput({ idempotencyKey: "invoice-42" }), db);
    const replay = await createOneTimeSchedule(scheduleInput({ idempotencyKey: "invoice-42" }), db);

    expect(first.retry).toBe(false);
    expect(replay.retry).toBe(true);
    expect(replay.message.id).toBe(first.message.id);

    const rows = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.organizationId, FIRST_ORG.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "scheduled",
      scheduledAt: expect.any(String),
      scheduleId: null,
    });
  });

  it("rejects the same idempotency key with a different payload", async () => {
    await createOneTimeSchedule(scheduleInput({ idempotencyKey: "invoice-42" }), db);

    await expect(
      createOneTimeSchedule(
        scheduleInput({ idempotencyKey: "invoice-42", subject: "Different subject" }),
        db,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
  });

  it("isolates listing and retrieval by organization", async () => {
    const created = await createOneTimeSchedule(scheduleInput(), db);

    const firstList = await listOneTimeSchedules(FIRST_ORG.id, { limit: 50, offset: 0 }, db);
    const secondList = await listOneTimeSchedules(SECOND_ORG.id, { limit: 50, offset: 0 }, db);

    expect(firstList.schedules.map((schedule) => schedule.id)).toEqual([created.message.id]);
    expect(secondList.schedules).toEqual([]);
    await expect(getOneTimeSchedule(SECOND_ORG.id, created.message.id, db)).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("does not expose recurring schedule occurrences through the one-time API", async () => {
    const created = await createOneTimeSchedule(scheduleInput(), db);
    const [recurring] = await db
      .insert(schema.emailSchedules)
      .values({
        id: crypto.randomUUID(),
        organizationId: FIRST_ORG.id,
        name: "Recurring schedule",
        cronExpression: "0 9 * * *",
        timeZone: "UTC",
        fromAddress: "sender@example.com",
        toAddresses: JSON.stringify(["recipient@example.com"]),
        subject: "Recurring hello",
        htmlBody: "<p>Hello</p>",
        status: "active",
        nextRunAt: SCHEDULED_AT,
        runCount: 0,
        isTest: false,
        metadata: "{}",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const [occurrence] = await db
      .insert(schema.emailMessages)
      .values({
        organizationId: FIRST_ORG.id,
        fromAddress: "sender@example.com",
        toAddresses: JSON.stringify(["recipient@example.com"]),
        subject: "Recurring hello",
        htmlBody: "<p>Hello</p>",
        status: "scheduled",
        scheduledAt: SCHEDULED_AT,
        scheduleId: recurring!.id,
        isTest: false,
        attemptCount: 0,
        totalCostMicros: "0",
        metadata: "{}",
        createdAt: now,
      })
      .returning();

    const listed = await listOneTimeSchedules(FIRST_ORG.id, { limit: 50, offset: 0 }, db);

    expect(listed.schedules.map((schedule) => schedule.id)).toEqual([created.message.id]);
    await expect(getOneTimeSchedule(FIRST_ORG.id, occurrence!.id, db)).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
    await expect(cancelOneTimeSchedule(FIRST_ORG.id, occurrence!.id, db)).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("does not let one organization cancel another organization's schedule", async () => {
    const created = await createOneTimeSchedule(scheduleInput(), db);

    await expect(
      cancelOneTimeSchedule(SECOND_ORG.id, created.message.id, db),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    const [row] = await db
      .select({ status: schema.emailMessages.status })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, created.message.id));
    expect(row?.status).toBe("scheduled");
  });

  it("cancels a scheduled message once and rejects a repeated cancellation", async () => {
    const created = await createOneTimeSchedule(scheduleInput(), db);

    const cancelled = await cancelOneTimeSchedule(FIRST_ORG.id, created.message.id, db);

    expect(cancelled.status).toBe("cancelled");
    await expect(cancelOneTimeSchedule(FIRST_ORG.id, created.message.id, db)).rejects.toMatchObject(
      { code: "VALIDATION_ERROR", statusCode: 400 },
    );
  });

  it("does not let cancellation override a send claim", async () => {
    const created = await createOneTimeSchedule(scheduleInput(), db);

    await db
      .update(schema.emailMessages)
      .set({ status: "sending" })
      .where(
        and(
          eq(schema.emailMessages.id, created.message.id),
          eq(schema.emailMessages.status, "scheduled"),
        ),
      );

    await expect(cancelOneTimeSchedule(FIRST_ORG.id, created.message.id, db)).rejects.toMatchObject(
      {
        code: "CONFLICT",
        statusCode: 409,
      },
    );
  });

  it("enforces the plan's pending-schedule cap", async () => {
    for (let index = 0; index < 10; index += 1) {
      await createOneTimeSchedule(scheduleInput(), db);
    }

    await expect(createOneTimeSchedule(scheduleInput(), db)).rejects.toBeInstanceOf(PlanLimitError);
  });
});
