import { sqliteTable, text, index, unique } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { emailMessages } from "./email";
import { sendAttempts } from "./send-attempts";

export const providerEvents = sqliteTable(
  "provider_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    emailMessageId: text("email_message_id")
      .notNull()
      .references(() => emailMessages.id, { onDelete: "cascade" }),
    sendAttemptId: text("send_attempt_id").references(() => sendAttempts.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type", { length: 16 }).notNull(),
    rawPayload: text("raw_payload"),
    occurredAt: text("occurred_at").notNull(),
    /** The recipient the event is about, normalised (trimmed, lower-cased). */
    recipient: text("recipient").notNull().default(""),
    /**
     * The provider's own id for the event, when the provider supplies a
     * stable per-event id (SendGrid's `sg_event_id`, Postmark's record id).
     * Empty when the provider has no such id — the dedupe key then falls
     * back to the attempt, type, recipient and timestamp.
     */
    providerEventId: text("provider_event_id").notNull().default(""),
    /**
     * The identity of the event. Unique, so the insert itself is the atomic
     * claim: a replayed delivery cannot be recorded twice.
     */
    dedupeKey: text("dedupe_key").notNull().default(""),
    /** When the state transitions of the event were applied. */
    stateAppliedAt: text("state_applied_at"),
    /** When the event was published to the outbound fan-out queue. */
    fanoutSentAt: text("fanout_sent_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    messageIdx: index("provider_events_message_idx").on(table.emailMessageId),
    dedupeKeyUnique: unique("provider_events_dedupe_key_unique").on(table.dedupeKey),
  }),
);

export const providerEventsRelations = relations(providerEvents, ({ one }) => ({
  message: one(emailMessages, {
    fields: [providerEvents.emailMessageId],
    references: [emailMessages.id],
  }),
  attempt: one(sendAttempts, {
    fields: [providerEvents.sendAttemptId],
    references: [sendAttempts.id],
  }),
}));

export type ProviderEvent = typeof providerEvents.$inferSelect;
export type NewProviderEvent = typeof providerEvents.$inferInsert;
