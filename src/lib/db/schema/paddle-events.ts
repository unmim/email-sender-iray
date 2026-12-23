import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";

export const paddleEvents = sqliteTable(
  "paddle_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    paddleEventId: text("paddle_event_id").notNull().unique(),
    eventType: text("event_type").notNull(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    occurredAt: text("occurred_at").notNull(),
    rawPayload: text("raw_payload").notNull(),
    status: text("status", { length: 16 }).notNull().default("received"),
    /** What the event did to the local state (for example `skipped-out-of-order`). */
    action: text("action"),
    processingError: text("processing_error"),
    receivedAt: text("received_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    processedAt: text("processed_at"),
  },
  (table) => ({
    orgIdx: index("paddle_events_org_idx").on(table.organizationId),
    typeIdx: index("paddle_events_type_idx").on(table.eventType),
  }),
);

export const paddleEventsRelations = relations(paddleEvents, ({ one }) => ({
  organization: one(organizations, {
    fields: [paddleEvents.organizationId],
    references: [organizations.id],
  }),
}));

export type PaddleEvent = typeof paddleEvents.$inferSelect;
export type NewPaddleEvent = typeof paddleEvents.$inferInsert;
