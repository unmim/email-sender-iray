import { env } from "cloudflare:workers";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { createD1Db, type D1Db } from "@/lib/db/d1-client";
import {
  claimExecutionForApproval,
  countPendingExecutions,
  findPendingExecution,
  getExecutionById,
  insertExecution,
  listExecutions,
  rejectExecution,
  updateExecutionStatus,
} from "@/lib/ai/automation-records";

const ORGANIZATION_ID = "org_ai_executions_01";
const OTHER_ORGANIZATION_ID = "org_ai_executions_02";
const SCHEDULE_ID = "schedule_ai_executions_01";
const OTHER_SCHEDULE_ID = "schedule_ai_executions_02";
const USER_ID = "user_ai_executions_01";

const now = new Date().toISOString();

const OCCURRENCE = "2026-11-10T09:00:00.000Z";
const NEXT_OCCURRENCE = "2026-11-17T09:00:00.000Z";

let db: D1Db;

async function seedOrganization(id: string, name: string): Promise<void> {
  await db.insert(schema.organizations).values({
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    createdAt: now,
    updatedAt: now,
  });
}

async function seedSchedule(id: string, organizationId: string, name: string): Promise<void> {
  await db.insert(schema.emailSchedules).values({
    id,
    organizationId,
    name,
    cronExpression: "0 9 * * 1",
    timeZone: "UTC",
    fromAddress: "news@acme.dev",
    toAddresses: JSON.stringify(["subscriber@example.com"]),
    subject: "Weekly digest",
    recipientProfileId: null,
    aiEnabled: true,
    aiProvider: "builtin",
    aiMode: "ask",
    aiContextFields: JSON.stringify(["purpose"]),
    aiInstruction: "Write a short update.",
    status: "active",
    runCount: 0,
    isTest: false,
    metadata: "{}",
    createdAt: now,
    updatedAt: now,
  });
}

async function seedUser(): Promise<void> {
  await db.insert(schema.user).values({
    id: USER_ID,
    name: "Automation Admin",
    email: "automation-admin@example.com",
    emailVerified: true,
    role: "admin",
    banned: false,
    createdAt: now,
    updatedAt: now,
  });
}

async function insertOccurrence(
  occurrenceAt = OCCURRENCE,
  status: schema.AutomationExecutionStatus = "pending_approval",
): Promise<schema.EmailScheduleExecution | null> {
  return insertExecution(db, {
    organizationId: ORGANIZATION_ID,
    scheduleId: SCHEDULE_ID,
    occurrenceAt,
    status,
    contextFields: ["purpose"],
  });
}

beforeAll(() => {
  db = createD1Db(env.DB);
});

beforeEach(async () => {
  await env.DB.exec("DELETE FROM email_schedule_executions");
  await env.DB.exec("DELETE FROM email_messages");
  await env.DB.exec("DELETE FROM email_schedules");
  await env.DB.exec("DELETE FROM organizations");
  await env.DB.exec('DELETE FROM "user"');

  await seedOrganization(ORGANIZATION_ID, "AI Executions");
  await seedOrganization(OTHER_ORGANIZATION_ID, "Other AI Executions");
  await seedSchedule(SCHEDULE_ID, ORGANIZATION_ID, "Weekly digest");
  await seedSchedule(OTHER_SCHEDULE_ID, OTHER_ORGANIZATION_ID, "Other digest");
  await seedUser();
});

describe("AI schedule execution records (real D1)", () => {
  it("stores one row per occurrence and ignores a repeated instant", async () => {
    const first = await insertOccurrence();
    const duplicate = await insertOccurrence();

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();

    const rows = await db
      .select()
      .from(schema.emailScheduleExecutions)
      .where(eq(schema.emailScheduleExecutions.scheduleId, SCHEDULE_ID));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.contextFields).toBe(JSON.stringify(["purpose"]));
  });

  it("accepts the next occurrence of the same schedule", async () => {
    await insertOccurrence();
    const next = await insertOccurrence(NEXT_OCCURRENCE);

    expect(next).not.toBeNull();
    const rows = await db
      .select()
      .from(schema.emailScheduleExecutions)
      .where(eq(schema.emailScheduleExecutions.scheduleId, SCHEDULE_ID));
    expect(rows).toHaveLength(2);
  });

  it("lets only the first approval claim an occurrence", async () => {
    const execution = await insertOccurrence();

    const first = await claimExecutionForApproval(db, execution!.id, USER_ID);
    const second = await claimExecutionForApproval(db, execution!.id, USER_ID);

    expect(first).toBe(true);
    expect(second).toBe(false);

    const stored = await getExecutionById(db, ORGANIZATION_ID, execution!.id);
    expect(stored).toMatchObject({ status: "approved", approvedByUserId: USER_ID });
    expect(stored?.approvedAt).not.toBeNull();
  });

  it("cannot reject an occurrence that was already approved", async () => {
    const execution = await insertOccurrence();
    await claimExecutionForApproval(db, execution!.id, USER_ID);

    await expect(rejectExecution(db, execution!.id, USER_ID)).resolves.toBe(false);
    const stored = await getExecutionById(db, ORGANIZATION_ID, execution!.id);
    expect(stored?.status).toBe("approved");
  });

  it("rejects a pending occurrence exactly once", async () => {
    const execution = await insertOccurrence();

    await expect(rejectExecution(db, execution!.id, USER_ID)).resolves.toBe(true);
    await expect(rejectExecution(db, execution!.id, USER_ID)).resolves.toBe(false);

    const stored = await getExecutionById(db, ORGANIZATION_ID, execution!.id);
    expect(stored?.status).toBe("rejected");
  });

  it("finds only the occurrence that is waiting for approval", async () => {
    await insertOccurrence(OCCURRENCE, "sent");
    await insertOccurrence(NEXT_OCCURRENCE, "pending_approval");

    const pending = await findPendingExecution(db, SCHEDULE_ID);

    expect(pending?.occurrenceAt).toBe(NEXT_OCCURRENCE);
  });

  it("returns no pending occurrence when every run was handled", async () => {
    await insertOccurrence(OCCURRENCE, "sent");

    await expect(findPendingExecution(db, SCHEDULE_ID)).resolves.toBeNull();
  });

  it("persists the generated content and clears a previous error", async () => {
    const execution = await insertOccurrence(OCCURRENCE, "generating");
    await updateExecutionStatus(db, execution!.id, "failed", { error: "provider timeout" });

    await updateExecutionStatus(db, execution!.id, "pending_approval", {
      subject: "Weekly update",
      body: "Hello from ESIray.",
      aiProvider: "builtin",
      aiModel: "model_01",
      error: null,
    });

    const stored = await getExecutionById(db, ORGANIZATION_ID, execution!.id);
    expect(stored).toMatchObject({
      status: "pending_approval",
      subject: "Weekly update",
      body: "Hello from ESIray.",
      aiProvider: "builtin",
      aiModel: "model_01",
      error: null,
    });
  });

  it("lists only the runs of the requested organization, newest first", async () => {
    await db.insert(schema.emailScheduleExecutions).values([
      {
        id: "exec_older",
        organizationId: ORGANIZATION_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceAt: OCCURRENCE,
        status: "sent",
        contextFields: "[]",
        createdAt: "2026-11-10T09:00:00.000Z",
        updatedAt: "2026-11-10T09:00:00.000Z",
      },
      {
        id: "exec_newer",
        organizationId: ORGANIZATION_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceAt: NEXT_OCCURRENCE,
        status: "pending_approval",
        contextFields: "[]",
        createdAt: "2026-11-17T09:00:00.000Z",
        updatedAt: "2026-11-17T09:00:00.000Z",
      },
    ]);

    const other = await insertExecution(db, {
      organizationId: OTHER_ORGANIZATION_ID,
      scheduleId: OTHER_SCHEDULE_ID,
      occurrenceAt: OCCURRENCE,
      status: "pending_approval",
      contextFields: [],
    });

    const runs = await listExecutions(db, {
      organizationId: ORGANIZATION_ID,
      limit: 50,
      offset: 0,
    });

    expect(runs.map((run) => run.id)).toEqual(["exec_newer", "exec_older"]);
    expect(runs.map((run) => run.id)).not.toContain(other?.id);
  });

  it("filters the run history by status", async () => {
    await insertOccurrence(OCCURRENCE, "sent");
    await insertOccurrence(NEXT_OCCURRENCE, "pending_approval");

    const pending = await listExecutions(db, {
      organizationId: ORGANIZATION_ID,
      status: "pending_approval",
      limit: 50,
      offset: 0,
    });

    expect(pending).toHaveLength(1);
    expect(pending[0]?.occurrenceAt).toBe(NEXT_OCCURRENCE);
  });

  it("matches nothing for a status the schema does not define", async () => {
    await insertOccurrence();

    const runs = await listExecutions(db, {
      organizationId: ORGANIZATION_ID,
      status: "not-a-status",
      limit: 50,
      offset: 0,
    });

    expect(runs).toEqual([]);
  });

  it("counts only the runs still waiting for approval", async () => {
    await insertOccurrence(OCCURRENCE, "pending_approval");
    await insertOccurrence(NEXT_OCCURRENCE, "sent");

    await expect(countPendingExecutions(db, ORGANIZATION_ID)).resolves.toBe(1);
  });

  it("removes the run history with its schedule", async () => {
    await insertOccurrence();

    await db.delete(schema.emailSchedules).where(eq(schema.emailSchedules.id, SCHEDULE_ID));

    const remaining = await db
      .select()
      .from(schema.emailScheduleExecutions)
      .where(
        and(
          eq(schema.emailScheduleExecutions.organizationId, ORGANIZATION_ID),
          eq(schema.emailScheduleExecutions.scheduleId, SCHEDULE_ID),
        ),
      );
    expect(remaining).toEqual([]);
  });
});
