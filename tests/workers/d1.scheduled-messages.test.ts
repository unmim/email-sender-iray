import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import { initEncryption, encrypt } from "@/lib/encryption";
import { processScheduledMessages } from "@/lib/scheduled-messages";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { fakeBrevoApiKey, fakeResendApiKey } from "../helpers/fake-keys";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Scheduled Execution Org",
  slug: "scheduled-execution-org",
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
  baseCostPerEmailMicros: "300",
  capabilities: JSON.stringify({}),
  isActive: true,
  createdAt: now,
};

function resendSuccess(): Response {
  return new Response(JSON.stringify({ id: `resend_${crypto.randomUUID()}` }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Re-arming resolves from "now + 1 minute", so the expected next occurrence
 * depends on the wall clock of the run. These helpers recompute the matching
 * calendar boundary independently of the cron module, which keeps the weekly
 * and monthly assertions valid on any day of the week or month.
 */
function searchStartUtc(): Date {
  const after = new Date();
  return new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 60_000);
}

function nextWeeklyOccurrenceUtc(): Date {
  const from = searchStartUtc();
  const candidate = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  while (candidate.getUTCDay() !== 1 || candidate.getTime() < from.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate;
}

function nextMonthlyOccurrenceUtc(): Date {
  const from = searchStartUtc();
  const candidate = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (candidate.getTime() < from.getTime()) {
    candidate.setUTCMonth(candidate.getUTCMonth() + 1, 1);
  }
  return candidate;
}

describe("Scheduled message execution (real D1)", () => {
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
    await env.DB.exec("DELETE FROM email_schedules");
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

  async function seedResendProvider(
    overrides: Partial<schema.NewEmailProvider> = {},
  ): Promise<string> {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values(RESEND_CATALOG);
    await db.insert(schema.sendingDomains).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      domain: "resend.dev",
      createdAt: now,
    });

    const encryptedCredentials = await encrypt(
      JSON.stringify({ api_key: fakeResendApiKey("scheduled") }),
    );
    const [provider] = await db
      .insert(schema.emailProviders)
      .values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        providerId: RESEND_CATALOG.id,
        displayName: "Resend",
        encryptedCredentials,
        isEnabled: true,
        priority: 100,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
      })
      .returning();

    await db.insert(schema.providerHealth).values({
      emailProviderId: provider!.id,
      status: "healthy",
      consecutiveFailures: 0,
      updatedAt: now,
    });

    return provider!.id;
  }

  async function seedBrevoProvider(priority = 50): Promise<string> {
    await db.insert(schema.providerCatalog).values(BREVO_CATALOG);

    const encryptedCredentials = await encrypt(
      JSON.stringify({ api_key: fakeBrevoApiKey("scheduled") }),
    );
    const [provider] = await db
      .insert(schema.emailProviders)
      .values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        providerId: BREVO_CATALOG.id,
        displayName: "Brevo",
        encryptedCredentials,
        isEnabled: true,
        priority,
        costOverrideMicros: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(schema.providerHealth).values({
      emailProviderId: provider!.id,
      status: "healthy",
      consecutiveFailures: 0,
      updatedAt: now,
    });

    return provider!.id;
  }

  async function insertDueMessage(
    overrides: Partial<schema.NewEmailMessage> = {},
  ): Promise<string> {
    const [message] = await db
      .insert(schema.emailMessages)
      .values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        fromAddress: "onboarding@resend.dev",
        toAddresses: JSON.stringify(["delivered@resend.dev"]),
        subject: "Scheduled delivery",
        htmlBody: "<p>Hello</p>",
        status: "scheduled",
        scheduledAt: new Date(Date.now() - 60_000).toISOString(),
        attemptCount: 0,
        totalCostMicros: "0",
        metadata: "{}",
        createdAt: now,
        ...overrides,
      })
      .returning();
    return message!.id;
  }

  async function insertDueSchedule(
    overrides: Partial<schema.NewEmailSchedule> = {},
  ): Promise<string> {
    const [schedule] = await db
      .insert(schema.emailSchedules)
      .values({
        id: crypto.randomUUID(),
        organizationId: TEST_ORG.id,
        name: "Daily digest",
        cronExpression: "0 12 * * *",
        timeZone: "UTC",
        fromAddress: "onboarding@resend.dev",
        toAddresses: JSON.stringify(["delivered@resend.dev"]),
        subject: "Daily digest",
        htmlBody: "<p>Digest</p>",
        status: "active",
        nextRunAt: new Date(Date.now() - 60_000).toISOString(),
        runCount: 0,
        isTest: false,
        metadata: "{}",
        createdAt: now,
        updatedAt: now,
        ...overrides,
      })
      .returning();
    return schedule!.id;
  }

  async function subscribeFreePlan(): Promise<void> {
    const seed = PLANS_SEED.find((plan) => plan.slug === "free");
    if (!seed) throw new Error("Free plan seed not found");
    const [plan] = await db
      .insert(schema.plans)
      .values({ id: crypto.randomUUID(), ...seed, createdAt: now })
      .returning();

    await db.insert(schema.subscriptions).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
      paddleCustomerId: `ctm_${crypto.randomUUID()}`,
      planId: plan!.id,
      includedVolume: plan!.includedVolume,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  }

  it("sends a due one-time message exactly once under concurrent cron invocations", async () => {
    await seedResendProvider();
    const messageId = await insertDueMessage();
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([processScheduledMessages(), processScheduledMessages()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("delivered");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, messageId));
    expect(attempts).toHaveLength(1);

    const usage = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.organizationId, TEST_ORG.id));
    expect(usage).toHaveLength(1);
    expect(usage[0]!.emailsSent).toBe(1);
  });

  it("hands an API-created schedule to the normal send pipeline", async () => {
    await seedResendProvider();
    await subscribeFreePlan();

    const created = await createOneTimeSchedule(
      {
        organizationId: TEST_ORG.id,
        fromAddress: "onboarding@resend.dev",
        toAddresses: ["delivered@resend.dev"],
        subject: "API scheduled delivery",
        htmlBody: "<p>Hello from the API</p>",
        scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
      db,
    );

    await db
      .update(schema.emailMessages)
      .set({ scheduledAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(schema.emailMessages.id, created.message.id));

    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, created.message.id));
    expect(message!.status).toBe("delivered");
  });

  it("does not send a message whose scheduled instant is still in the future", async () => {
    await seedResendProvider();
    const messageId = await insertDueMessage({
      scheduledAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("scheduled");
  });

  it("never sends a message cancelled before its due time", async () => {
    await seedResendProvider();
    const messageId = await insertDueMessage({ status: "cancelled", completedAt: now });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("cancelled");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, messageId));
    expect(attempts).toHaveLength(0);
  });

  it("fails a due message without sending when the monthly quota is exhausted", async () => {
    await seedResendProvider();
    const messageId = await insertDueMessage();
    const periodStart = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
    );
    const periodEnd = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1),
    );
    await db.insert(schema.usageLedger).values({
      organizationId: TEST_ORG.id,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      emailsSent: 10_000,
      totalCostMicros: "0",
      planIncludedVolume: 10_000,
      overageCount: 0,
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("failed");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, messageId));
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.errorCode).toBe("QUOTA_EXCEEDED");
  });

  it("fails a due message without sending when provider credentials are unusable", async () => {
    await seedResendProvider({ encryptedCredentials: "not-a-valid-ciphertext" });
    const messageId = await insertDueMessage();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("all_providers_failed");

    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, messageId));
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.errorCode).toBe("CREDENTIALS_ERROR");
  });

  it("runs a recurring occurrence exactly once under concurrent cron invocations", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule();
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([processScheduledMessages(), processScheduledMessages()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("delivered");

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.runCount).toBe(1);
    expect(schedule!.lastRunStatus).toBe("success");
    expect(new Date(schedule!.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it("sends a recurring occurrence through the provider pinned on the schedule", async () => {
    const pinnedProviderId = await seedResendProvider();
    const otherProviderId = await seedBrevoProvider();
    const scheduleId = await insertDueSchedule({ emailProviderId: pinnedProviderId });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain("api.resend.com");
    expect(requestedUrl).not.toContain("api.brevo.com");

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("delivered");
    expect(occurrences[0]!.emailProviderId).toBe(pinnedProviderId);
    expect(occurrences[0]!.finalProviderId).toBe(pinnedProviderId);
    expect(occurrences[0]!.finalProviderId).not.toBe(otherProviderId);

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("success");
  });

  it("puts a plain-text-only schedule body into the HTML part of the occurrence", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule({
      htmlBody: null,
      textBody: "Plain text digest",
    });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("delivered");
    expect(occurrences[0]!.htmlBody).toContain("Plain text digest");
    expect(occurrences[0]!.textBody).toContain("Plain text digest");
  });

  it("mirrors an HTML-only schedule body into the plain-text part of the occurrence", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule({
      htmlBody: "<p>HTML digest</p>",
      textBody: null,
    });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("delivered");
    expect(occurrences[0]!.textBody).toContain("HTML digest");
    expect(occurrences[0]!.textBody).not.toContain("<p>");
  });

  it("fails the occurrence with an actionable error when the pinned provider is disabled", async () => {
    const providerId = await seedResendProvider({ isEnabled: false });
    const scheduleId = await insertDueSchedule({ emailProviderId: providerId });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("failed");
    expect(schedule!.lastRunError).toBe("Specified email provider is not enabled or not found");
  });

  it("sends a one-time scheduled message through the provider pinned on the message", async () => {
    const pinnedProviderId = await seedResendProvider();
    await seedBrevoProvider();
    const messageId = await insertDueMessage({ emailProviderId: pinnedProviderId });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain("api.resend.com");
    expect(requestedUrl).not.toContain("api.brevo.com");

    const [message] = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, messageId));
    expect(message!.status).toBe("delivered");
    expect(message!.finalProviderId).toBe(pinnedProviderId);
  });

  it("fails a recurring occurrence without sending when the schedule has no subject", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule({ subject: null });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("failed");
    expect(schedule!.lastRunError).toBe(
      "A subject is required for a recurring schedule occurrence",
    );

    const messages = await db.select().from(schema.emailMessages);
    expect(messages).toHaveLength(0);
  });

  it("advances a failed recurring occurrence instead of retrying it every minute", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ name: "validation_error", message: "bad request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("failed");
    expect(schedule!.lastRunError).toBeTruthy();
    expect(schedule!.runCount).toBe(0);
    expect(new Date(schedule!.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("all_providers_failed");

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const afterSecondRun = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(afterSecondRun).toHaveLength(1);
  });

  it("records an ambiguous recurring outcome once and never retries it", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("failed");
    expect(schedule!.lastRunError).toContain("Send outcome unknown");
    expect(new Date(schedule!.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]!.status).toBe("pending_reconciliation");

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const attempts = await db
      .select()
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, occurrences[0]!.id));
    expect(attempts).toHaveLength(1);
  });

  it("completes a recurring schedule when maxRuns is reached", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule({ maxRuns: 1, runCount: 1 });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.status).toBe("completed");
  });

  it("does not process a schedule that is paused", async () => {
    await seedResendProvider();
    const scheduleId = await insertDueSchedule({ status: "paused" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();
    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(and(eq(schema.emailSchedules.id, scheduleId)));
    expect(schedule!.runCount).toBe(0);
    expect(schedule!.status).toBe("paused");
  });

  it("stops a schedule whose cadence is below the downgraded plan floor", async () => {
    await seedResendProvider();
    await subscribeFreePlan();
    const scheduleId = await insertDueSchedule({ cronExpression: "0 * * * *" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).not.toHaveBeenCalled();

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.status).toBe("error");
    expect(schedule!.lastRunStatus).toBe("failed");
    expect(schedule!.lastRunError).toContain("at most every 1440 minutes");
    expect(schedule!.runCount).toBe(0);

    const occurrences = await db
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.scheduleId, scheduleId));
    expect(occurrences).toHaveLength(0);
  });

  it("keeps running a daily schedule on the Free plan", async () => {
    await seedResendProvider();
    await subscribeFreePlan();
    const scheduleId = await insertDueSchedule();
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.status).toBe("active");
    expect(schedule!.lastRunStatus).toBe("success");
  });

  it("runs and re-arms a weekly schedule instead of completing it after one run", async () => {
    await seedResendProvider();
    await subscribeFreePlan();
    const scheduleId = await insertDueSchedule({
      name: "Weekly digest",
      cronExpression: "0 0 * * 1",
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.status).toBe("active");
    expect(schedule!.lastRunStatus).toBe("success");
    expect(new Date(schedule!.nextRunAt!).getTime()).toBe(nextWeeklyOccurrenceUtc().getTime());

    await processScheduledMessages();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("runs and re-arms a monthly schedule", async () => {
    await seedResendProvider();
    await subscribeFreePlan();
    const scheduleId = await insertDueSchedule({
      name: "Monthly digest",
      cronExpression: "0 0 1 * *",
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.status).toBe("active");
    expect(schedule!.lastRunStatus).toBe("success");
    expect(new Date(schedule!.nextRunAt!).getTime()).toBe(nextMonthlyOccurrenceUtc().getTime());
  });

  it("re-arms a non-UTC schedule at the real instant for its time zone", async () => {
    await seedResendProvider();
    await subscribeFreePlan();
    const scheduleId = await insertDueSchedule({
      name: "Paris morning digest",
      cronExpression: "0 9 * * *",
      timeZone: "Europe/Paris",
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const fetchMock = vi.fn().mockImplementation(async () => resendSuccess());
    vi.stubGlobal("fetch", fetchMock);

    await processScheduledMessages();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [schedule] = await db
      .select()
      .from(schema.emailSchedules)
      .where(eq(schema.emailSchedules.id, scheduleId));
    expect(schedule!.lastRunStatus).toBe("success");
    // 09:00 in Paris is 07:00Z under CEST and 08:00Z under CET — never 09:00Z.
    expect(schedule!.nextRunAt).toMatch(/T0[78]:00:00\.000Z$/);
    expect(new Date(schedule!.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  });
});
