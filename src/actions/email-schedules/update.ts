"use server";

import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembershipOrNotFound,
  isOrgAdmin,
  recordAudit,
} from "../_lib";
import { eq, and } from "drizzle-orm";
import { serializeEmailSchedule } from "./shared";
import type { SerializedEmailSchedule } from "./shared";
import { UpdateEmailScheduleSchema, validateCronExpression } from "./validate";
import { assertAutomationConfigurable } from "./automation";
import { parseContextFields } from "@/lib/ai/automation-policy";
import type { ProfileContextKey } from "@/lib/ai/prompts";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";
import { getNextRunInstant } from "@/lib/cron";
import { sanitizeEmailHtml } from "@/lib/html-sanitize";

export interface UpdateEmailScheduleInput {
  id: string;
  organizationId: string;
  name?: string;
  description?: string | null;
  cronExpression?: string;
  timeZone?: string;
  fromAddress?: string;
  toAddresses?: string[];
  subject?: string | null;
  htmlBody?: string | null;
  textBody?: string | null;
  replyToAddress?: string | null;
  tag?: string | null;
  templateId?: string | null;
  emailProviderId?: string | null;
  recipientProfileId?: string | null;
  aiEnabled?: boolean;
  aiProvider?: string | null;
  aiMode?: "disabled" | "ask" | "allow";
  aiContextFields?: ProfileContextKey[];
  aiInstruction?: string | null;
  status?: "active" | "paused" | "completed" | "error";
  maxRuns?: number | null;
  isTest?: boolean;
  metadata?: Record<string, unknown>;
}

export async function updateEmailSchedule(
  input: UpdateEmailScheduleInput,
): Promise<SerializedEmailSchedule> {
  const db = getDb();
  const parsed = UpdateEmailScheduleSchema.safeParse(input);
  if (!parsed.success) {
    throw new ActionError("Invalid input", "VALIDATION_ERROR", 400);
  }

  const validated = parsed.data;

  if (validated.cronExpression !== undefined) {
    const cronValid = validateCronExpression(validated.cronExpression, "cronExpression");
    if (!cronValid.valid) {
      throw new ActionError(cronValid.error!, "VALIDATION_ERROR", 400);
    }
  }

  const membership = await verifyOrgMembershipOrNotFound(
    validated.organizationId!,
    "Email schedule",
  );
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update email schedules", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({
      id: emailSchedules.id,
      organizationId: emailSchedules.organizationId,
      status: emailSchedules.status,
      cronExpression: emailSchedules.cronExpression,
      timeZone: emailSchedules.timeZone,
      recipientProfileId: emailSchedules.recipientProfileId,
      aiEnabled: emailSchedules.aiEnabled,
      aiProvider: emailSchedules.aiProvider,
      aiMode: emailSchedules.aiMode,
      aiContextFields: emailSchedules.aiContextFields,
      aiInstruction: emailSchedules.aiInstruction,
    })
    .from(emailSchedules)
    .where(
      and(
        eq(emailSchedules.id, validated.id!),
        eq(emailSchedules.organizationId, validated.organizationId!),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  const automationPatch = {
    aiEnabled: validated.aiEnabled ?? existing.aiEnabled,
    aiMode: validated.aiMode ?? existing.aiMode,
    aiProvider: validated.aiProvider !== undefined ? validated.aiProvider : existing.aiProvider,
    aiContextFields: validated.aiContextFields ?? parseContextFields(existing.aiContextFields),
    aiInstruction:
      validated.aiInstruction !== undefined ? validated.aiInstruction : existing.aiInstruction,
    recipientProfileId:
      validated.recipientProfileId !== undefined
        ? validated.recipientProfileId
        : existing.recipientProfileId,
  };
  const touchesAutomation =
    validated.aiEnabled !== undefined ||
    validated.aiMode !== undefined ||
    validated.aiProvider !== undefined ||
    validated.aiContextFields !== undefined ||
    validated.aiInstruction !== undefined ||
    validated.recipientProfileId !== undefined;

  if (touchesAutomation) {
    await assertAutomationConfigurable(validated.organizationId!, automationPatch);
  }

  if (validated.name !== undefined) {
    const [nameConflict] = await db
      .select({ id: emailSchedules.id })
      .from(emailSchedules)
      .where(
        and(
          eq(emailSchedules.organizationId, validated.organizationId!),
          eq(emailSchedules.name, validated.name),
        ),
      )
      .limit(1);

    if (nameConflict && nameConflict.id !== validated.id!) {
      throw new ActionError("A schedule with this name already exists", "CONFLICT", 409);
    }
  }

  const becomesActive = validated.status === "active" && existing.status !== "active";
  if (becomesActive) {
    await assertActiveRecurringScheduleCap(validated.organizationId!);
  }

  const nextCronExpression = validated.cronExpression ?? existing.cronExpression;
  const nextTimeZone = validated.timeZone ?? existing.timeZone;
  if (nextCronExpression !== existing.cronExpression || nextTimeZone !== existing.timeZone) {
    await assertRecurringInterval(validated.organizationId!, nextCronExpression, nextTimeZone);
  }

  const updates: Record<string, unknown> = {};
  const updateableFields = [
    "name",
    "description",
    "cronExpression",
    "timeZone",
    "fromAddress",
    "toAddresses",
    "subject",
    "htmlBody",
    "textBody",
    "replyToAddress",
    "tag",
    "templateId",
    "emailProviderId",
    "recipientProfileId",
    "aiEnabled",
    "aiProvider",
    "aiMode",
    "aiContextFields",
    "aiInstruction",
    "status",
    "maxRuns",
    "isTest",
    "metadata",
  ] as const;

  for (const field of updateableFields) {
    const value = validated[field];
    if (value !== undefined) {
      if (field === "toAddresses") {
        updates[field] = JSON.stringify(value);
      } else if (field === "metadata") {
        updates[field] = JSON.stringify(value);
      } else if (field === "aiContextFields") {
        updates[field] = JSON.stringify(value);
      } else if (field === "htmlBody" && typeof value === "string") {
        updates[field] = sanitizeEmailHtml(value);
      } else {
        updates[field] = value;
      }
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const nextStatus = validated.status ?? existing.status;
  const scheduleChanged =
    nextCronExpression !== existing.cronExpression || nextTimeZone !== existing.timeZone;
  if ((scheduleChanged || becomesActive) && nextStatus === "active") {
    const nextRunAt = getNextRunInstant(nextCronExpression, new Date(), nextTimeZone);
    if (!nextRunAt) {
      throw new ActionError(
        "This cron expression never fires — check the month and day fields",
        "VALIDATION_ERROR",
        400,
      );
    }
    updates.nextRunAt = nextRunAt.toISOString();
  }

  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(emailSchedules)
    .set(updates)
    .where(
      and(
        eq(emailSchedules.id, validated.id!),
        eq(emailSchedules.organizationId, validated.organizationId!),
      ),
    )
    .returning();

  if (!result) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId: validated.organizationId!,
    actorUserId: membership.userId,
    action: "email_schedule.updated",
    targetType: "email_schedule",
    targetId: result.id,
    metadata: { changes: Object.keys(updates).filter((k) => k !== "updatedAt") },
  });

  return serialize(serializeEmailSchedule(result));
}
