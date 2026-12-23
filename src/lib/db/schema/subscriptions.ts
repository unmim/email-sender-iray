import { sqliteTable, text, integer, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { plans } from "./plans";

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .unique()
      .references(() => organizations.id, { onDelete: "cascade" }),
    paddleSubscriptionId: text("paddle_subscription_id").notNull().unique(),
    paddleCustomerId: text("paddle_customer_id").notNull(),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    includedVolume: integer("included_volume").notNull().default(1000),
    status: text("status", { length: 16 }).notNull().default("active"),
    currentPeriodStart: text("current_period_start"),
    currentPeriodEnd: text("current_period_end"),
    /**
     * The last Paddle event that was applied to this row.
     *
     * Paddle does not guarantee webhook delivery order, so the watermark
     * decides which event may change the stored state: only an event that is
     * strictly newer (by `paddle_event_epoch_ms`, with `paddle_event_id` as
     * the deterministic tie-break) is applied. The raw timestamp is kept for
     * the audit trail.
     */
    paddleEventOccurredAt: text("paddle_event_occurred_at"),
    paddleEventEpochMs: integer("paddle_event_epoch_ms"),
    paddleEventId: text("paddle_event_id"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    customerIdx: index("subscriptions_customer_idx").on(table.paddleCustomerId),
  }),
);

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  organization: one(organizations, {
    fields: [subscriptions.organizationId],
    references: [organizations.id],
  }),
  plan: one(plans, {
    fields: [subscriptions.planId],
    references: [plans.id],
  }),
}));

export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
