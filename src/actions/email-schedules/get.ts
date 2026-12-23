"use server";

import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, and, desc } from "drizzle-orm";
import { serializeEmailSchedule } from "./shared";
import type { SerializedEmailSchedule } from "./shared";

interface GetEmailScheduleInput {
  id: string;
  organizationId: string;
}

interface ListEmailSchedulesInput {
  organizationId: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export async function getEmailSchedule({
  id,
  organizationId,
}: GetEmailScheduleInput): Promise<SerializedEmailSchedule> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembershipOrNotFound(organizationId, "Email schedule");

  const [result] = await db
    .select()
    .from(emailSchedules)
    .where(and(eq(emailSchedules.id, id), eq(emailSchedules.organizationId, organizationId)))
    .limit(1);

  if (!result) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  return serialize(serializeEmailSchedule(result));
}

export async function listEmailSchedules({
  organizationId,
  status,
  limit = 50,
  offset = 0,
}: ListEmailSchedulesInput): Promise<SerializedEmailSchedule[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const whereClause = and(
    eq(emailSchedules.organizationId, organizationId),
    status ? eq(emailSchedules.status, status) : undefined,
  );

  const results = await db
    .select()
    .from(emailSchedules)
    .where(whereClause)
    .orderBy(desc(emailSchedules.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(results.map(serializeEmailSchedule));
}
