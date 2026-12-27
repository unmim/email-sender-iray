import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  getSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/services/db", () => ({ createAuditLogInternal: vi.fn() }));
vi.mock("@/lib/ai/automation-records", () => ({
  getExecutionById: vi.fn(),
  claimExecutionForApproval: vi.fn(),
  rejectExecution: vi.fn(),
  updateExecutionStatus: vi.fn(),
}));
vi.mock("@/lib/ai/automation-runner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/automation-runner")>();
  return { ...actual, deliverGeneratedContent: vi.fn() };
});
vi.mock("@/lib/schedule-execution-checks", () => ({ runScheduleExecutionChecks: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { createAuditLogInternal } from "@/lib/services/db";
import {
  claimExecutionForApproval,
  getExecutionById,
  rejectExecution,
  updateExecutionStatus,
} from "@/lib/ai/automation-records";
import { deliverGeneratedContent } from "@/lib/ai/automation-runner";
import { runScheduleExecutionChecks } from "@/lib/schedule-execution-checks";
import {
  getAutomationExecution,
  listAutomationExecutions,
} from "@/actions/email-schedules/executions";
import { approveAutomationExecution } from "@/actions/email-schedules/approve";
import { rejectAutomationExecution } from "@/actions/email-schedules/reject";
import { AuthorizationError } from "@/domain/errors";

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const SCHEDULE_ID = "schedule_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const EXECUTION_ID = "exec_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const USER_ID = "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const OCCURRENCE_AT = "2026-11-10T09:00:00.000Z";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAudit = vi.mocked(createAuditLogInternal);
const mockedGetExecution = vi.mocked(getExecutionById);
const mockedClaim = vi.mocked(claimExecutionForApproval);
const mockedReject = vi.mocked(rejectExecution);
const mockedUpdateStatus = vi.mocked(updateExecutionStatus);
const mockedDeliver = vi.mocked(deliverGeneratedContent);
const mockedChecks = vi.mocked(runScheduleExecutionChecks);

const EXECUTION_ROW = {
  id: EXECUTION_ID,
  organizationId: ORGANIZATION_ID,
  scheduleId: SCHEDULE_ID,
  occurrenceAt: OCCURRENCE_AT,
  status: "pending_approval",
  subject: "Weekly update",
  body: "Hello from ESIray.",
  aiProvider: "builtin",
  aiModel: "model_01",
  contextFields: JSON.stringify(["purpose"]),
  error: null,
  messageId: null,
  approvedAt: null,
  approvedByUserId: null,
  createdAt: "2026-11-10T09:00:05.000Z",
  updatedAt: "2026-11-10T09:00:05.000Z",
};

const SCHEDULE_ROW = {
  id: SCHEDULE_ID,
  organizationId: ORGANIZATION_ID,
  name: "Weekly digest",
  description: null,
  cronExpression: "0 9 * * 1",
  timeZone: "UTC",
  fromAddress: "news@acme.dev",
  toAddresses: JSON.stringify(["subscriber@example.com"]),
  subject: "Weekly digest",
  htmlBody: null,
  textBody: null,
  replyToAddress: null,
  tag: null,
  templateId: null,
  emailProviderId: null,
  recipientProfileId: "profile_01",
  aiEnabled: true,
  aiProvider: "builtin",
  aiMode: "ask",
  aiContextFields: JSON.stringify(["purpose"]),
  aiInstruction: "Write a short update.",
  status: "active",
  nextRunAt: OCCURRENCE_AT,
  lastRunAt: null,
  lastRunStatus: null,
  lastRunError: null,
  runCount: 1,
  maxRuns: null,
  isTest: false,
  metadata: "{}",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

function membership(role = "admin") {
  return {
    role,
    userId: USER_ID,
    user: { name: "E2E Admin" },
  } as unknown as Awaited<ReturnType<typeof verifyOrganizationMembership>>;
}

type QueryNode = Record<string, unknown> & {
  then: (resolve: (value: unknown) => unknown) => unknown;
};

interface FakeDb {
  db: ReturnType<typeof getDb>;
  node: QueryNode;
}

const QUERY_METHODS = [
  "from",
  "innerJoin",
  "where",
  "orderBy",
  "limit",
  "offset",
  "set",
  "returning",
];

function createDb(selects: unknown[][] = [[]]): FakeDb {
  const queue = [...selects];

  const node: Record<string, unknown> = {};
  for (const method of QUERY_METHODS) {
    node[method] = vi.fn(() => node);
  }
  node.then = (resolve: (value: unknown) => unknown) => resolve(queue.shift() ?? []);

  const db = {
    select: vi.fn((_fields?: unknown) => node),
    insert: vi.fn(() => node),
    update: vi.fn(() => node),
    delete: vi.fn(() => node),
  } as unknown as ReturnType<typeof getDb>;

  mockedGetDb.mockReturnValue(db);
  return { db, node: node as QueryNode };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAudit.mockResolvedValue(undefined as never);
  mockedGetExecution.mockResolvedValue(null);
  mockedClaim.mockResolvedValue(true);
  mockedReject.mockResolvedValue(true);
  mockedChecks.mockResolvedValue(null);
  mockedDeliver.mockResolvedValue({ status: "sent", messageId: "message_01", error: null });
});

describe("listAutomationExecutions", () => {
  it("requires an organization", async () => {
    await expect(listAutomationExecutions({ organizationId: "" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("rejects a status the schema does not define", async () => {
    createDb();

    await expect(
      listAutomationExecutions({ organizationId: ORGANIZATION_ID, status: "unknown" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
  });

  it("returns the runs of the organization with their schedule name", async () => {
    createDb([[{ execution: EXECUTION_ROW, scheduleName: "Weekly digest" }]]);

    const runs = await listAutomationExecutions({ organizationId: ORGANIZATION_ID });

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: EXECUTION_ID,
      scheduleName: "Weekly digest",
      status: "pending_approval",
      contextFields: ["purpose"],
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith(ORGANIZATION_ID);
  });

  it("clamps the page size and offset to the supported window", async () => {
    const { node } = createDb();

    await listAutomationExecutions({
      organizationId: ORGANIZATION_ID,
      limit: 500,
      offset: -10,
    });

    expect(node.limit).toHaveBeenCalledWith(100);
    expect(node.offset).toHaveBeenCalledWith(0);
  });

  it("propagates a membership failure", async () => {
    createDb();
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("Not a member"));

    await expect(
      listAutomationExecutions({ organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ name: "AuthorizationError" });
  });
});

describe("getAutomationExecution", () => {
  it("requires the organization and the run", async () => {
    await expect(
      getAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: "" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
  });

  it("returns the requested run", async () => {
    createDb([[{ execution: EXECUTION_ROW, scheduleName: "Weekly digest" }]]);

    const run = await getAutomationExecution({
      organizationId: ORGANIZATION_ID,
      executionId: EXECUTION_ID,
    });

    expect(run).toMatchObject({ id: EXECUTION_ID, scheduleName: "Weekly digest" });
  });

  it("reports a run of another organization as not found", async () => {
    createDb([[]]);

    await expect(
      getAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("hides the existence of the organization from non-members", async () => {
    createDb();
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("Not a member"));

    await expect(
      getAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: "Automation run not found", statusCode: 404 });
  });
});

describe("approveAutomationExecution", () => {
  it("refuses members without the admin role", async () => {
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });
    expect(mockedClaim).not.toHaveBeenCalled();
  });

  it("reports a missing run as not found", async () => {
    createDb();

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("refuses a run that is no longer awaiting approval", async () => {
    createDb();
    mockedGetExecution.mockResolvedValue({ ...EXECUTION_ROW, status: "sent" });

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
      message: expect.stringContaining("no longer awaiting"),
    });
    expect(mockedClaim).not.toHaveBeenCalled();
  });

  it("refuses an incomplete draft", async () => {
    createDb();
    mockedGetExecution.mockResolvedValue({ ...EXECUTION_ROW, body: null });

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: expect.stringContaining("incomplete") });
  });

  it("reports a deleted schedule", async () => {
    createDb([[]]);
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: "The schedule for this run no longer exists" });
  });

  it("refuses to send for a paused schedule", async () => {
    createDb([[{ ...SCHEDULE_ROW, status: "paused" }]]);
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: expect.stringContaining("not active") });
    expect(mockedClaim).not.toHaveBeenCalled();
  });

  it("refuses to send past the run limit", async () => {
    createDb([[{ ...SCHEDULE_ROW, runCount: 3, maxRuns: 3 }]]);
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: expect.stringContaining("run limit") });
  });

  it("lets only one of two approvers win the claim", async () => {
    createDb([[SCHEDULE_ROW]]);
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);
    mockedClaim.mockResolvedValue(false);

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: "This automation run was already handled" });
    expect(mockedDeliver).not.toHaveBeenCalled();
  });

  it("records the run as failed when a send gate now refuses it", async () => {
    createDb([[SCHEDULE_ROW]]);
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);
    mockedChecks.mockResolvedValue(
      "Monthly send quota exhausted — upgrade your plan to send more emails",
    );

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "SCHEDULE_EXECUTION_BLOCKED", statusCode: 409 });

    expect(mockedUpdateStatus).toHaveBeenCalledWith(
      expect.anything(),
      EXECUTION_ID,
      "failed",
      expect.objectContaining({ error: expect.stringContaining("quota exhausted") }),
    );
    expect(mockedDeliver).not.toHaveBeenCalled();
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_schedule.ai_occurrence_blocked" }),
    );
  });

  it("sends the approved draft through the normal pipeline", async () => {
    createDb([[SCHEDULE_ROW]]);
    mockedGetExecution
      .mockResolvedValueOnce(EXECUTION_ROW)
      .mockResolvedValueOnce({ ...EXECUTION_ROW, status: "sent", messageId: "message_01" });

    const run = await approveAutomationExecution({
      organizationId: ORGANIZATION_ID,
      executionId: EXECUTION_ID,
    });

    expect(mockedClaim).toHaveBeenCalledWith(expect.anything(), EXECUTION_ID, USER_ID);
    expect(mockedDeliver).toHaveBeenCalledWith(
      expect.anything(),
      SCHEDULE_ROW,
      { subject: "Weekly update", body: "Hello from ESIray." },
      {
        occurrenceAt: OCCURRENCE_AT,
        idempotencyKey: `ai_${SCHEDULE_ID}_${OCCURRENCE_AT}`,
      },
    );
    expect(mockedUpdateStatus).toHaveBeenCalledWith(
      expect.anything(),
      EXECUTION_ID,
      "sent",
      expect.objectContaining({ messageId: "message_01" }),
    );
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_schedule.ai_occurrence_approved" }),
    );
    expect(run).toMatchObject({ status: "sent", messageId: "message_01" });
  });

  it("surfaces a delivery failure without pretending the run was sent", async () => {
    createDb([[SCHEDULE_ROW]]);
    mockedGetExecution.mockResolvedValueOnce(EXECUTION_ROW);
    mockedDeliver.mockResolvedValue({
      status: "failed",
      messageId: "message_01",
      error: "All providers failed",
    });

    await expect(
      approveAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "SCHEDULE_SEND_FAILED", statusCode: 502 });

    expect(mockedUpdateStatus).toHaveBeenCalledWith(
      expect.anything(),
      EXECUTION_ID,
      "failed",
      expect.objectContaining({ error: "All providers failed" }),
    );
  });
});

describe("rejectAutomationExecution", () => {
  it("refuses members without the admin role", async () => {
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      rejectAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });
    expect(mockedReject).not.toHaveBeenCalled();
  });

  it("requires the organization and the run", async () => {
    await expect(
      rejectAutomationExecution({ organizationId: "", executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
  });

  it("reports a missing run as not found", async () => {
    createDb();

    await expect(
      rejectAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("refuses a run that is no longer awaiting approval", async () => {
    createDb();
    mockedGetExecution.mockResolvedValue({ ...EXECUTION_ROW, status: "rejected" });

    await expect(
      rejectAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
    expect(mockedReject).not.toHaveBeenCalled();
  });

  it("lets only one of two members reject the run", async () => {
    createDb();
    mockedGetExecution.mockResolvedValue(EXECUTION_ROW);
    mockedReject.mockResolvedValue(false);

    await expect(
      rejectAutomationExecution({ organizationId: ORGANIZATION_ID, executionId: EXECUTION_ID }),
    ).rejects.toMatchObject({ message: "This automation run was already handled" });
  });

  it("rejects the run without sending anything", async () => {
    createDb();
    mockedGetExecution
      .mockResolvedValueOnce(EXECUTION_ROW)
      .mockResolvedValueOnce({ ...EXECUTION_ROW, status: "rejected" });

    const run = await rejectAutomationExecution({
      organizationId: ORGANIZATION_ID,
      executionId: EXECUTION_ID,
    });

    expect(mockedReject).toHaveBeenCalledWith(expect.anything(), EXECUTION_ID, USER_ID);
    expect(mockedDeliver).not.toHaveBeenCalled();
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_schedule.ai_occurrence_rejected" }),
    );
    expect(run).toMatchObject({ status: "rejected" });
  });
});
