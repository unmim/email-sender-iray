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
import { eq, and, desc } from "drizzle-orm";
import { serializeEmailSchedule } from "./shared";
import { CreateEmailScheduleSchema, validateCronExpression } from "./validate";
import { assertAutomationConfigurable } from "./automation";
import type { ProfileContextKey } from "@/lib/ai/prompts";
import type { SerializedEmailSchedule } from "./shared";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";
import { getNextRunInstant } from "@/lib/cron";
import { sanitizeEmailHtml } from "@/lib/html-sanitize";

export interface CreateEmailScheduleInput {
  organizationId: string;
  name: string;
  description?: string;
  cronExpression: string;
  timeZone: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  tag?: string;
  templateId?: string;
  emailProviderId?: string;
  recipientProfileId?: string;
  aiEnabled?: boolean;
  aiProvider?: string;
  aiMode?: "disabled" | "ask" | "allow";
  aiContextFields?: ProfileContextKey[];
  aiInstruction?: string;
  status?: "active" | "paused";
  maxRuns?: number;
  isTest?: boolean;
  metadata?: Record<string, unknown>;
}

export async function createEmailSchedule(
  input: CreateEmailScheduleInput,
): Promise<SerializedEmailSchedule> {
  const db = getDb();
  const parsed = CreateEmailScheduleSchema.safeParse(input);
  if (!parsed.success) {
    throw new ActionError("Invalid input", "VALIDATION_ERROR", 400);
  }

  const validated = parsed.data;

  const cronValid = validateCronExpression(validated.cronExpression, "cronExpression");
  if (!cronValid.valid) {
    throw new ActionError(cronValid.error!, "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(
    validated.organizationId,
    "Email schedule",
  );
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can create email schedules", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({ id: emailSchedules.id })
    .from(emailSchedules)
    .where(
      and(
        eq(emailSchedules.organizationId, validated.organizationId),
        eq(emailSchedules.name, validated.name),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("A schedule with this name already exists", "CONFLICT", 409);
  }

  await assertAutomationConfigurable(validated.organizationId, validated);

  if (validated.status === "active") {
    await assertActiveRecurringScheduleCap(validated.organizationId);
  }
  await assertRecurringInterval(
    validated.organizationId,
    validated.cronExpression,
    validated.timeZone,
  );

  const now = new Date().toISOString();
  const nextRunAt =
    validated.status === "active"
      ? getNextRunInstant(validated.cronExpression, new Date(now), validated.timeZone)
      : null;

  if (validated.status === "active" && !nextRunAt) {
    throw new ActionError(
      "This cron expression never fires — check the month and day fields",
      "VALIDATION_ERROR",
      400,
    );
  }

  const [result] = await db
    .insert(emailSchedules)
    .values({
      organizationId: validated.organizationId,
      name: validated.name,
      description: validated.description ?? null,
      cronExpression: validated.cronExpression,
      timeZone: validated.timeZone,
      fromAddress: validated.fromAddress,
      toAddresses: JSON.stringify(validated.toAddresses),
      subject: validated.subject ?? null,
      htmlBody: validated.htmlBody ? sanitizeEmailHtml(validated.htmlBody) : null,
      textBody: validated.textBody ?? null,
      replyToAddress: validated.replyToAddress ?? null,
      tag: validated.tag ?? null,
      templateId: validated.templateId ?? null,
      emailProviderId: validated.emailProviderId ?? null,
      recipientProfileId: validated.recipientProfileId ?? null,
      aiEnabled: validated.aiEnabled,
      aiProvider: validated.aiProvider ?? null,
      aiMode: validated.aiMode,
      aiContextFields: JSON.stringify(validated.aiContextFields),
      aiInstruction: validated.aiInstruction ?? null,
      status: validated.status,
      nextRunAt: nextRunAt ? nextRunAt.toISOString() : null,
      maxRuns: validated.maxRuns ?? null,
      isTest: validated.isTest,
      metadata: JSON.stringify(validated.metadata),
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create email schedule", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId: validated.organizationId,
    actorUserId: membership.userId,
    action: "email_schedule.created",
    targetType: "email_schedule",
    targetId: result.id,
    metadata: { name: result.name, cronExpression: result.cronExpression },
  });

  return serialize(serializeEmailSchedule(result));
}
