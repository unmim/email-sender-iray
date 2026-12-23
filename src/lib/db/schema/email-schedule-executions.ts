import { sqliteTable, text, index, unique } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { emailSchedules, emailMessages } from "./email";
import { user } from "./auth";

export const AUTOMATION_EXECUTION_STATUSES = [
  "generating",
  "pending_approval",
  "approved",
  "sent",
  "rejected",
  "failed",
  "skipped",
  "pending_reconciliation",
] as const;

export type AutomationExecutionStatus = (typeof AUTOMATION_EXECUTION_STATUSES)[number];

/**
 * One row per occurrence of an AI-assisted recurring schedule.
 *
 * The row is the unit of idempotency and of visibility: the unique index on
 * (schedule_id, occurrence_at) makes a repeated cron tick a no-op, and the
 * stored status tells the dashboard whether an occurrence is waiting for a
 * human, was sent, was rejected, or failed (and why).
 */
export const emailScheduleExecutions = sqliteTable(
  "email_schedule_executions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    scheduleId: text("schedule_id")
      .notNull()
      .references(() => emailSchedules.id, { onDelete: "cascade" }),
    occurrenceAt: text("occurrence_at").notNull(),
    status: text("status", { length: 24 }).notNull(),
    subject: text("subject", { length: 500 }),
    body: text("body"),
    aiProvider: text("ai_provider", { length: 50 }),
    aiModel: text("ai_model", { length: 100 }),
    contextFields: text("context_fields").notNull().default("[]"),
    error: text("error"),
    messageId: text("message_id").references(() => emailMessages.id, { onDelete: "set null" }),
    approvedAt: text("approved_at"),
    approvedByUserId: text("approved_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    occurrenceUnique: unique("email_schedule_executions_occurrence_unique").on(
      table.scheduleId,
      table.occurrenceAt,
    ),
    orgCreatedIdx: index("email_schedule_executions_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    orgStatusIdx: index("email_schedule_executions_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
  }),
);

export const emailScheduleExecutionsRelations = relations(emailScheduleExecutions, ({ one }) => ({
  organization: one(organizations, {
    fields: [emailScheduleExecutions.organizationId],
    references: [organizations.id],
  }),
  schedule: one(emailSchedules, {
    fields: [emailScheduleExecutions.scheduleId],
    references: [emailSchedules.id],
  }),
  message: one(emailMessages, {
    fields: [emailScheduleExecutions.messageId],
    references: [emailMessages.id],
  }),
  approvedBy: one(user, {
    fields: [emailScheduleExecutions.approvedByUserId],
    references: [user.id],
  }),
}));

export type EmailScheduleExecution = typeof emailScheduleExecutions.$inferSelect;
export type NewEmailScheduleExecution = typeof emailScheduleExecutions.$inferInsert;
