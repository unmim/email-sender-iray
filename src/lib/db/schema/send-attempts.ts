import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { emailMessages } from "./email";
import { emailProviders } from "./email-providers";

export const sendAttempts = sqliteTable(
  "send_attempts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    emailMessageId: text("email_message_id")
      .notNull()
      .references(() => emailMessages.id, { onDelete: "cascade" }),
    emailProviderId: text("email_provider_id").references(() => emailProviders.id, {
      onDelete: "set null",
    }),
    attemptNumber: integer("attempt_number").notNull(),
    status: text("status", { length: 16 }).notNull(),
    providerMessageId: text("provider_message_id"),
    errorCode: text("error_code", { length: 100 }),
    errorMessage: text("error_message"),
    latencyMs: integer("latency_ms"),
    costMicros: text("cost_micros").default("0"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    messageIdx: index("send_attempts_message_idx").on(table.emailMessageId),
    providerCreatedIdx: index("send_attempts_provider_created_idx").on(
      table.emailProviderId,
      table.createdAt,
    ),
    providerMessageIdx: index("send_attempts_provider_message_idx").on(
      table.providerMessageId,
      table.emailProviderId,
    ),
  }),
);

export const sendAttemptsRelations = relations(sendAttempts, ({ one }) => ({
  message: one(emailMessages, {
    fields: [sendAttempts.emailMessageId],
    references: [emailMessages.id],
  }),
  provider: one(emailProviders, {
    fields: [sendAttempts.emailProviderId],
    references: [emailProviders.id],
  }),
}));

export type SendAttempt = typeof sendAttempts.$inferSelect;
export type NewSendAttempt = typeof sendAttempts.$inferInsert;
