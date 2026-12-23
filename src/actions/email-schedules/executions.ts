"use server";

import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import {
  AUTOMATION_EXECUTION_STATUSES,
  emailScheduleExecutions,
  emailSchedules,
} from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { serializeAutomationExecution } from "./shared";
import type { SerializedAutomationExecution } from "./shared";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface ListAutomationExecutionsInput {
  organizationId: string;
  scheduleId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

/**
 * Lists AI automation runs for one organization, newest first.
 *
 * Runs are a read surface for every organization member: they are the audit
 * trail of what the automation generated and what happened to it, so members
 * can see that nothing was sent silently.
 */
export async function listAutomationExecutions(
  input: ListAutomationExecutionsInput,
): Promise<SerializedAutomationExecution[]> {
  const { organizationId, scheduleId, status, limit, offset } = input;
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (
    status !== undefined &&
    !(AUTOMATION_EXECUTION_STATUSES as readonly string[]).includes(status)
  ) {
    throw new ActionError("Unknown automation run status", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const db = getDb();
  const rows = await db
    .select({
      execution: emailScheduleExecutions,
      scheduleName: emailSchedules.name,
    })
    .from(emailScheduleExecutions)
    .innerJoin(emailSchedules, eq(emailSchedules.id, emailScheduleExecutions.scheduleId))
    .where(
      and(
        eq(emailScheduleExecutions.organizationId, organizationId),
        scheduleId ? eq(emailScheduleExecutions.scheduleId, scheduleId) : undefined,
        status ? eq(emailScheduleExecutions.status, status) : undefined,
      ),
    )
    .orderBy(desc(emailScheduleExecutions.createdAt))
    .limit(Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT))
    .offset(Math.max(offset ?? 0, 0));

  return serialize(
    rows.map((row) => serializeAutomationExecution(row.execution, row.scheduleName)),
  );
}

export interface GetAutomationExecutionInput {
  organizationId: string;
  executionId: string;
}

export async function getAutomationExecution({
  organizationId,
  executionId,
}: GetAutomationExecutionInput): Promise<SerializedAutomationExecution> {
  if (!organizationId || !executionId) {
    throw new ActionError("organizationId and executionId are required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembershipOrNotFound(organizationId, "Automation run");

  const db = getDb();
  const [row] = await db
    .select({
      execution: emailScheduleExecutions,
      scheduleName: emailSchedules.name,
    })
    .from(emailScheduleExecutions)
    .innerJoin(emailSchedules, eq(emailSchedules.id, emailScheduleExecutions.scheduleId))
    .where(
      and(
        eq(emailScheduleExecutions.id, executionId),
        eq(emailScheduleExecutions.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!row) {
    throw new ActionError("Automation run not found", "NOT_FOUND", 404);
  }

  return serialize(serializeAutomationExecution(row.execution, row.scheduleName));
}
