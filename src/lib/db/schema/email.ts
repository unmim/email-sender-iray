import { sqliteTable, text, integer, index, unique } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { apiKeys } from "./api-keys";
import { emailProviders } from "./email-providers";
import { sendAttempts } from "./send-attempts";
import { providerEvents } from "./provider-events";
import { emailTemplates } from "./email-templates";
import { recipientProfiles } from "./recipient-profiles";

export const emailSchedules = sqliteTable(
  "email_schedules",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name", { length: 120 }).notNull(),
    description: text("description", { length: 500 }),
    cronExpression: text("cron_expression", { length: 100 }).notNull(),
    timeZone: text("time_zone", { length: 50 }).notNull().default("UTC"),
    fromAddress: text("from_address", { length: 320 }).notNull(),
    toAddresses: text("to_addresses").notNull(),
    subject: text("subject", { length: 500 }),
    htmlBody: text("html_body"),
    textBody: text("text_body"),
    replyToAddress: text("reply_to_address", { length: 320 }),
    tag: text("tag", { length: 100 }),
    templateId: text("template_id").references(() => emailTemplates.id, { onDelete: "set null" }),
    emailProviderId: text("email_provider_id").references(() => emailProviders.id, {
      onDelete: "set null",
    }),
    recipientProfileId: text("recipient_profile_id").references(() => recipientProfiles.id, {
      onDelete: "set null",
    }),
    aiEnabled: integer("ai_enabled", { mode: "boolean" }).notNull().default(false),
    aiProvider: text("ai_provider", { length: 50 }),
    aiMode: text("ai_mode", { length: 16 }).default("disabled"),
    aiContextFields: text("ai_context_fields").notNull().default("[]"),
    aiInstruction: text("ai_instruction"),
    status: text("status", { length: 20 }).notNull().default("active"),
    nextRunAt: text("next_run_at"),
    lastRunAt: text("last_run_at"),
    lastRunStatus: text("last_run_status", { length: 20 }),
    lastRunError: text("last_run_error"),
    runCount: integer("run_count").notNull().default(0),
    maxRuns: integer("max_runs"),
    isTest: integer("is_test", { mode: "boolean" }).notNull().default(false),
    metadata: text("metadata").default("{}"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    orgIdx: index("email_schedules_org_idx").on(table.organizationId),
    statusIdx: index("email_schedules_status_idx").on(table.status),
    nextRunIdx: index("email_schedules_next_run_idx").on(table.nextRunAt),
    orgNameUnique: unique("email_schedules_org_name_unique").on(table.organizationId, table.name),
  }),
);

export const emailMessages = sqliteTable(
  "email_messages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    apiKeyId: text("api_key_id").references(() => apiKeys.id, {
      onDelete: "set null",
    }),
    idempotencyKey: text("idempotency_key", { length: 255 }),
    fromAddress: text("from_address", { length: 320 }).notNull(),
    replyToAddress: text("reply_to_address", { length: 320 }),
    toAddresses: text("to_addresses").notNull(),
    subject: text("subject"),
    htmlBody: text("html_body"),
    textBody: text("text_body"),
    tag: text("tag", { length: 100 }),
    status: text("status", { length: 24 }).notNull().default("queued"),
    scheduledAt: text("scheduled_at"),
    scheduleId: text("schedule_id").references(() => emailSchedules.id, { onDelete: "set null" }),
    isTest: integer("is_test", { mode: "boolean" }).notNull().default(false),
    emailProviderId: text("email_provider_id").references(() => emailProviders.id, {
      onDelete: "set null",
    }),
    finalProviderId: text("final_provider_id").references(() => emailProviders.id, {
      onDelete: "set null",
    }),
    attemptCount: integer("attempt_count").notNull().default(0),
    totalCostMicros: text("total_cost_micros").notNull().default("0"),
    metadata: text("metadata").default("{}"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    completedAt: text("completed_at"),
  },
  (table) => ({
    orgCreatedIdx: index("email_messages_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    scheduledIdx: index("email_messages_scheduled_idx").on(table.status, table.scheduledAt),
    orgStatusIdx: index("email_messages_org_status_idx").on(table.organizationId, table.status),
    uniqueIdempotency: unique().on(table.organizationId, table.idempotencyKey),
  }),
);

export const emailSchedulesRelations = relations(emailSchedules, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [emailSchedules.organizationId],
    references: [organizations.id],
  }),
  template: one(emailTemplates, {
    fields: [emailSchedules.templateId],
    references: [emailTemplates.id],
  }),
  provider: one(emailProviders, {
    fields: [emailSchedules.emailProviderId],
    references: [emailProviders.id],
  }),
  recipientProfile: one(recipientProfiles, {
    fields: [emailSchedules.recipientProfileId],
    references: [recipientProfiles.id],
  }),
}));

export const emailMessagesRelations = relations(emailMessages, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [emailMessages.organizationId],
    references: [organizations.id],
  }),
  apiKey: one(apiKeys, {
    fields: [emailMessages.apiKeyId],
    references: [apiKeys.id],
  }),
  finalProvider: one(emailProviders, {
    fields: [emailMessages.finalProviderId],
    references: [emailProviders.id],
  }),
  attempts: many(sendAttempts),
  events: many(providerEvents),
  schedule: one(emailSchedules, {
    fields: [emailMessages.scheduleId],
    references: [emailSchedules.id],
  }),
}));

export type EmailSchedule = typeof emailSchedules.$inferSelect;
export type NewEmailSchedule = typeof emailSchedules.$inferInsert;

export type EmailMessage = typeof emailMessages.$inferSelect;
export type NewEmailMessage = typeof emailMessages.$inferInsert;
