import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { webhookEndpoints } from "./webhook-endpoints";

export const WEBHOOK_DELIVERY_OUTCOMES = ["delivered", "retried", "disabled", "skipped"] as const;

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    attempt: integer("attempt").notNull(),
    outcome: text("outcome", { enum: WEBHOOK_DELIVERY_OUTCOMES }).notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    orgCreatedIdx: index("webhook_deliveries_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    endpointCreatedIdx: index("webhook_deliveries_endpoint_created_idx").on(
      table.endpointId,
      table.createdAt,
    ),
    attemptUnique: uniqueIndex("webhook_deliveries_attempt_unique").on(
      table.endpointId,
      table.eventId,
      table.attempt,
    ),
  }),
);

export const webhookDeliveriesRelations = relations(webhookDeliveries, ({ one }) => ({
  organization: one(organizations, {
    fields: [webhookDeliveries.organizationId],
    references: [organizations.id],
  }),
  endpoint: one(webhookEndpoints, {
    fields: [webhookDeliveries.endpointId],
    references: [webhookEndpoints.id],
  }),
}));

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type NewWebhookDelivery = typeof webhookDeliveries.$inferInsert;
export type WebhookDeliveryOutcome = (typeof WEBHOOK_DELIVERY_OUTCOMES)[number];
