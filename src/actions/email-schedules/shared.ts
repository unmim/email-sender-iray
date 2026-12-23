import type { EmailSchedule } from "@/lib/db/schema/email";
import type {
  AutomationExecutionStatus,
  EmailScheduleExecution,
} from "@/lib/db/schema/email-schedule-executions";
import { parseContextFields } from "@/lib/ai/automation-policy";
import type { ProfileContextKey } from "@/lib/ai/prompts";
import { serialize } from "../_lib";

export interface SerializedEmailSchedule {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  cronExpression: string;
  timeZone: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string | null;
  htmlBody: string | null;
  textBody: string | null;
  replyToAddress: string | null;
  tag: string | null;
  templateId: string | null;
  emailProviderId: string | null;
  recipientProfileId: string | null;
  aiEnabled: boolean;
  aiProvider: string | null;
  aiMode: "disabled" | "ask" | "allow";
  aiContextFields: ProfileContextKey[];
  aiInstruction: string | null;
  status: "active" | "paused" | "completed" | "error";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: "success" | "failed" | "skipped" | null;
  lastRunError: string | null;
  runCount: number;
  maxRuns: number | null;
  isTest: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export function serializeEmailSchedule(schedule: EmailSchedule): SerializedEmailSchedule {
  const aiEnabled =
    typeof schedule.aiEnabled === "number" ? schedule.aiEnabled === 1 : schedule.aiEnabled;
  const isTest = typeof schedule.isTest === "number" ? schedule.isTest === 1 : schedule.isTest;
  return serialize({
    id: schedule.id,
    organizationId: schedule.organizationId,
    name: schedule.name,
    description: schedule.description,
    cronExpression: schedule.cronExpression,
    timeZone: schedule.timeZone,
    fromAddress: schedule.fromAddress,
    toAddresses: JSON.parse(schedule.toAddresses),
    subject: schedule.subject,
    htmlBody: schedule.htmlBody,
    textBody: schedule.textBody,
    replyToAddress: schedule.replyToAddress,
    tag: schedule.tag,
    templateId: schedule.templateId,
    emailProviderId: schedule.emailProviderId,
    recipientProfileId: schedule.recipientProfileId,
    aiEnabled: aiEnabled,
    aiProvider: schedule.aiProvider,
    aiMode: (schedule.aiMode ?? "disabled") as "disabled" | "ask" | "allow",
    aiContextFields: parseContextFields(schedule.aiContextFields),
    aiInstruction: schedule.aiInstruction,
    status: schedule.status as "active" | "paused" | "completed" | "error",
    nextRunAt: schedule.nextRunAt,
    lastRunAt: schedule.lastRunAt,
    lastRunStatus: schedule.lastRunStatus as "success" | "failed" | "skipped" | null,
    lastRunError: schedule.lastRunError,
    runCount: schedule.runCount,
    maxRuns: schedule.maxRuns,
    isTest: isTest,
    metadata: JSON.parse(schedule.metadata || "{}"),
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
  });
}

export interface SerializedAutomationExecution {
  id: string;
  organizationId: string;
  scheduleId: string;
  scheduleName: string | null;
  occurrenceAt: string;
  status: AutomationExecutionStatus;
  subject: string | null;
  body: string | null;
  aiProvider: string | null;
  aiModel: string | null;
  contextFields: ProfileContextKey[];
  error: string | null;
  messageId: string | null;
  approvedAt: string | null;
  approvedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function serializeAutomationExecution(
  execution: EmailScheduleExecution,
  scheduleName: string | null = null,
): SerializedAutomationExecution {
  return serialize({
    id: execution.id,
    organizationId: execution.organizationId,
    scheduleId: execution.scheduleId,
    scheduleName,
    occurrenceAt: execution.occurrenceAt,
    status: execution.status as AutomationExecutionStatus,
    subject: execution.subject,
    body: execution.body,
    aiProvider: execution.aiProvider,
    aiModel: execution.aiModel,
    contextFields: parseContextFields(execution.contextFields),
    error: execution.error,
    messageId: execution.messageId,
    approvedAt: execution.approvedAt,
    approvedByUserId: execution.approvedByUserId,
    createdAt: execution.createdAt,
    updatedAt: execution.updatedAt,
  });
}
