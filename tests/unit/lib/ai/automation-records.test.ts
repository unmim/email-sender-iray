import { describe, it, expect, vi } from "vitest";
import {
  AUTOMATION_EXECUTION_STATUS_VALUES,
  claimExecutionForApproval,
  countPendingExecutions,
  findPendingExecution,
  getExecutionById,
  insertExecution,
  listExecutions,
  rejectExecution,
  updateExecutionStatus,
} from "@/lib/ai/automation-records";
import type { D1Db } from "@/lib/db/d1-client";
import type { EmailScheduleExecution } from "@/lib/db/schema";

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const SCHEDULE_ID = "schedule_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const EXECUTION_ID = "exec_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const USER_ID = "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const OCCURRENCE_AT = "2026-11-10T09:00:00.000Z";

const EXECUTION_ROW: EmailScheduleExecution = {
  id: EXECUTION_ID,
  organizationId: ORGANIZATION_ID,
  scheduleId: SCHEDULE_ID,
  occurrenceAt: OCCURRENCE_AT,
  status: "pending_approval",
  subject: "Weekly update",
  body: "Hello from ESIray",
  aiProvider: "builtin",
  aiModel: "@cf/meta/llama-3.1-8b-instruct",
  contextFields: JSON.stringify(["purpose"]),
  error: null,
  messageId: null,
  approvedAt: null,
  approvedByUserId: null,
  createdAt: "2026-11-10T09:00:05.000Z",
  updatedAt: "2026-11-10T09:00:05.000Z",
};

type QueryNode = Record<string, unknown> & {
  then: (resolve: (value: unknown) => unknown) => unknown;
};

interface FakeDb {
  db: D1Db;
  select: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  selectNode: QueryNode;
  insertNode: QueryNode;
  updateNode: QueryNode;
}

const QUERY_METHODS = [
  "from",
  "where",
  "orderBy",
  "limit",
  "offset",
  "values",
  "onConflictDoNothing",
  "set",
  "returning",
];

/**
 * A minimal thenable chain that mirrors the shape of a Drizzle query: every
 * builder method returns the same node and awaiting it yields the configured
 * rows.
 */
function createDb(
  options: { selects?: unknown[][]; inserted?: unknown[]; updated?: unknown[] } = {},
): FakeDb {
  const selects = [...(options.selects ?? [])];

  const makeNode = (rows: () => unknown[]): QueryNode => {
    const node: Record<string, unknown> = {};
    for (const method of QUERY_METHODS) {
      node[method] = vi.fn(() => node);
    }
    node.then = (resolve: (value: unknown) => unknown) => resolve(rows());
    return node as QueryNode;
  };

  const selectNode = makeNode(() => selects.shift() ?? []);
  const insertNode = makeNode(() => options.inserted ?? []);
  const updateNode = makeNode(() => options.updated ?? []);

  const select = vi.fn((_fields?: unknown) => selectNode);
  const insert = vi.fn((_table?: unknown) => insertNode);
  const update = vi.fn((_table?: unknown) => updateNode);

  return {
    db: { select, insert, update } as unknown as D1Db,
    select,
    insert,
    update,
    selectNode,
    insertNode,
    updateNode,
  };
}

function calledWith(node: QueryNode, method: string, index = 0): unknown {
  const spy = node[method] as ReturnType<typeof vi.fn>;
  return spy.mock.calls[index]?.[0];
}

describe("insertExecution", () => {
  it("stores the occurrence with its context fields as JSON", async () => {
    const { db, insertNode } = createDb({ inserted: [EXECUTION_ROW] });

    const result = await insertExecution(db, {
      organizationId: ORGANIZATION_ID,
      scheduleId: SCHEDULE_ID,
      occurrenceAt: OCCURRENCE_AT,
      status: "generating",
      contextFields: ["purpose", "tone"],
    });

    expect(calledWith(insertNode, "values")).toEqual(
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceAt: OCCURRENCE_AT,
        status: "generating",
        contextFields: JSON.stringify(["purpose", "tone"]),
      }),
    );
    expect(insertNode.onConflictDoNothing).toHaveBeenCalledTimes(1);
    expect(result).toEqual(EXECUTION_ROW);
  });

  it("returns null when the occurrence already exists", async () => {
    const { db } = createDb({ inserted: [] });

    const result = await insertExecution(db, {
      organizationId: ORGANIZATION_ID,
      scheduleId: SCHEDULE_ID,
      occurrenceAt: OCCURRENCE_AT,
      status: "generating",
      contextFields: [],
    });

    expect(result).toBeNull();
  });
});

describe("execution lookups", () => {
  it("scopes a run lookup to its organization", async () => {
    const { db } = createDb({ selects: [[EXECUTION_ROW]] });

    await expect(getExecutionById(db, ORGANIZATION_ID, EXECUTION_ID)).resolves.toEqual(
      EXECUTION_ROW,
    );
  });

  it("returns null when the run does not belong to the organization", async () => {
    const { db } = createDb({ selects: [[]] });

    await expect(getExecutionById(db, ORGANIZATION_ID, EXECUTION_ID)).resolves.toBeNull();
  });

  it("finds the pending occurrence of a schedule", async () => {
    const { db } = createDb({ selects: [[EXECUTION_ROW]] });

    await expect(findPendingExecution(db, SCHEDULE_ID)).resolves.toEqual(EXECUTION_ROW);
  });

  it("returns null when no occurrence is waiting for approval", async () => {
    const { db } = createDb({ selects: [[]] });

    await expect(findPendingExecution(db, SCHEDULE_ID)).resolves.toBeNull();
  });

  it("counts the runs still waiting for approval", async () => {
    const { db } = createDb({ selects: [[{ id: EXECUTION_ID }, { id: "exec_02" }]] });

    await expect(countPendingExecutions(db, ORGANIZATION_ID)).resolves.toBe(2);
  });
});

describe("updateExecutionStatus", () => {
  it("always writes the status and the update timestamp", async () => {
    const { db, updateNode } = createDb();

    await updateExecutionStatus(db, EXECUTION_ID, "sent");

    const updates = calledWith(updateNode, "set") as Record<string, unknown>;
    expect(updates.status).toBe("sent");
    expect(typeof updates.updatedAt).toBe("string");
    expect(updates).not.toHaveProperty("error");
    expect(updates).not.toHaveProperty("subject");
  });

  it("writes the generated content and the delivery error when provided", async () => {
    const { db, updateNode } = createDb();

    await updateExecutionStatus(db, EXECUTION_ID, "failed", {
      error: "The provider rejected the message.",
      subject: "Weekly update",
      body: "Hello",
      aiProvider: "builtin",
      aiModel: "model_01",
      messageId: "message_01",
    });

    expect(calledWith(updateNode, "set")).toMatchObject({
      status: "failed",
      error: "The provider rejected the message.",
      subject: "Weekly update",
      body: "Hello",
      aiProvider: "builtin",
      aiModel: "model_01",
      messageId: "message_01",
    });
  });

  it("clears a previous error when the new status has none", async () => {
    const { db, updateNode } = createDb();

    await updateExecutionStatus(db, EXECUTION_ID, "pending_approval", { error: null });

    expect(calledWith(updateNode, "set")).toMatchObject({ error: null });
  });
});

describe("claimExecutionForApproval", () => {
  it("reports success only when the row was still pending", async () => {
    const { db } = createDb({ updated: [{ id: EXECUTION_ID }] });

    await expect(claimExecutionForApproval(db, EXECUTION_ID, USER_ID)).resolves.toBe(true);
  });

  it("records who approved the run", async () => {
    const { db, updateNode } = createDb({ updated: [{ id: EXECUTION_ID }] });

    await claimExecutionForApproval(db, EXECUTION_ID, USER_ID);

    expect(calledWith(updateNode, "set")).toMatchObject({
      status: "approved",
      approvedByUserId: USER_ID,
    });
  });

  it("reports failure when a second approver loses the race", async () => {
    const { db } = createDb({ updated: [] });

    await expect(claimExecutionForApproval(db, EXECUTION_ID, USER_ID)).resolves.toBe(false);
  });
});

describe("rejectExecution", () => {
  it("moves a pending run to rejected", async () => {
    const { db, updateNode } = createDb({ updated: [{ id: EXECUTION_ID }] });

    await expect(rejectExecution(db, EXECUTION_ID, USER_ID)).resolves.toBe(true);
    expect(calledWith(updateNode, "set")).toMatchObject({
      status: "rejected",
      approvedByUserId: USER_ID,
    });
  });

  it("reports failure when the run is no longer pending", async () => {
    const { db } = createDb({ updated: [] });

    await expect(rejectExecution(db, EXECUTION_ID, USER_ID)).resolves.toBe(false);
  });
});

describe("listExecutions", () => {
  it("forwards the page window and returns the rows", async () => {
    const { db, selectNode } = createDb({ selects: [[EXECUTION_ROW]] });

    const rows = await listExecutions(db, {
      organizationId: ORGANIZATION_ID,
      limit: 20,
      offset: 40,
    });

    expect(rows).toEqual([EXECUTION_ROW]);
    expect(selectNode.limit).toHaveBeenCalledWith(20);
    expect(selectNode.offset).toHaveBeenCalledWith(40);
  });

  it("accepts a schedule and status filter", async () => {
    const { db } = createDb({ selects: [[]] });

    await expect(
      listExecutions(db, {
        organizationId: ORGANIZATION_ID,
        scheduleId: SCHEDULE_ID,
        status: "pending_approval",
        limit: 10,
        offset: 0,
      }),
    ).resolves.toEqual([]);
  });

  it("returns nothing for a status the schema does not define", async () => {
    const { db } = createDb({ selects: [[]] });

    await expect(
      listExecutions(db, {
        organizationId: ORGANIZATION_ID,
        status: "not-a-status",
        limit: 10,
        offset: 0,
      }),
    ).resolves.toEqual([]);
  });

  it("knows every stored status", () => {
    expect(AUTOMATION_EXECUTION_STATUS_VALUES).toEqual([
      "generating",
      "pending_approval",
      "approved",
      "sent",
      "rejected",
      "failed",
      "skipped",
      "pending_reconciliation",
    ]);
  });
});
