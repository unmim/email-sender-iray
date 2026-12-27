import { z } from "zod";
import { parseCronExpression } from "@/lib/cron";
import { SCHEDULE_TIMEZONES } from "@/lib/timezones";
import { AI_MAX_USER_INSTRUCTION_CHARS } from "@/lib/ai/config";
import { PROFILE_CONTEXT_KEYS } from "@/lib/ai/prompts";
import { validateAutomationConfig } from "@/lib/ai/automation-policy";

export const VALID_TIMEZONES: readonly string[] = SCHEDULE_TIMEZONES;

export function isValidCronExpression(cron: string): boolean {
  try {
    parseCronExpression(cron.trim());
    return true;
  } catch {
    return false;
  }
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return VALID_TIMEZONES.includes(tz);
  }
}

export function isValidEmailList(emails: string[]): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emails.every((email) => emailRegex.test(email.trim()));
}

export function parseEmailList(input: string): string[] {
  return input
    .split(",")
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
}

export const CreateEmailScheduleSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  cronExpression: z.string().refine((cron) => isValidCronExpression(cron), {
    message:
      "Invalid cron expression. Use standard 5-field format (minute hour day month weekday).",
  }),
  timeZone: z.string().refine((tz) => isValidTimezone(tz), {
    message: "Invalid timezone",
  }),
  fromAddress: z.string().email(),
  toAddresses: z
    .union([z.string().min(1), z.array(z.string()).min(1)])
    .transform((val) =>
      typeof val === "string"
        ? parseEmailList(val)
        : val.map((email) => email.trim()).filter((email) => email.length > 0),
    )
    .refine((emails) => emails.length > 0 && emails.length <= 50, {
      message: "1-50 recipients required",
    })
    .refine((emails) => isValidEmailList(emails), {
      message: "Invalid email format",
    }),
  subject: z.string().trim().min(1, "A subject is required").max(500),
  htmlBody: z.string().optional(),
  textBody: z.string().optional(),
  replyToAddress: z.string().email().optional(),
  tag: z.string().max(100).optional(),
  templateId: z.string().optional(),
  emailProviderId: z.string().optional(),
  recipientProfileId: z.string().optional(),
  aiEnabled: z.boolean().default(false),
  aiProvider: z.string().max(50).optional(),
  aiMode: z.enum(["disabled", "ask", "allow"]).default("disabled"),
  aiContextFields: z
    .array(z.enum(PROFILE_CONTEXT_KEYS))
    .max(PROFILE_CONTEXT_KEYS.length)
    .default([]),
  aiInstruction: z.string().max(AI_MAX_USER_INSTRUCTION_CHARS).optional(),
  status: z.enum(["active", "paused"]).default("active"),
  maxRuns: z.number().int().positive().optional(),
  isTest: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const UpdateEmailScheduleSchema = CreateEmailScheduleSchema.partial().extend({
  id: z.string().min(1),
  description: z.string().max(500).nullable().optional(),
  subject: z.string().trim().min(1, "A subject is required").max(500).optional(),
  htmlBody: z.string().nullable().optional(),
  textBody: z.string().nullable().optional(),
  replyToAddress: z.string().email().nullable().optional(),
  tag: z.string().max(100).nullable().optional(),
  templateId: z.string().nullable().optional(),
  emailProviderId: z.string().nullable().optional(),
  recipientProfileId: z.string().nullable().optional(),
  aiEnabled: z.boolean().optional(),
  aiProvider: z.string().max(50).nullable().optional(),
  aiMode: z.enum(["disabled", "ask", "allow"]).optional(),
  aiContextFields: z
    .array(z.enum(PROFILE_CONTEXT_KEYS))
    .max(PROFILE_CONTEXT_KEYS.length)
    .optional(),
  aiInstruction: z.string().max(AI_MAX_USER_INSTRUCTION_CHARS).nullable().optional(),
  status: z.enum(["active", "paused"]).optional(),
  isTest: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  maxRuns: z.number().int().positive().nullable().optional(),
});

export type CreateEmailScheduleInput = z.infer<typeof CreateEmailScheduleSchema>;
export type UpdateEmailScheduleInput = z.infer<typeof UpdateEmailScheduleSchema>;

export interface AutomationFields {
  recipientProfileId?: string | null;
  aiEnabled?: boolean;
  aiProvider?: string | null;
  aiMode?: string | null;
  aiContextFields?: string[];
  aiInstruction?: string | null;
}

/**
 * Checks that the AI settings of a schedule describe behaviour the executor
 * can actually carry out. Returns one actionable message per problem; the
 * caller rejects the request when the list is not empty.
 *
 * Cross-field rules live in `src/lib/ai/automation-policy.ts` so the cron
 * path applies exactly the same definition as the dashboard form.
 */
export function validateAutomationFields(fields: AutomationFields): string[] {
  return validateAutomationConfig({
    aiEnabled: fields.aiEnabled === true,
    aiMode: fields.aiMode ?? "disabled",
    aiProvider: fields.aiProvider ?? null,
    aiContextFields: fields.aiContextFields ?? [],
    aiInstruction: fields.aiInstruction ?? null,
    recipientProfileId: fields.recipientProfileId ?? null,
  });
}

export function validateCronExpression(
  cron: string,
  fieldName?: string,
): { valid: boolean; error?: string } {
  try {
    parseCronExpression(cron.trim());
    return { valid: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : null;
    return { valid: false, error: message ?? `Invalid ${fieldName ?? "cron"} expression format` };
  }
}
