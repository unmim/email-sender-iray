import { sqliteTable, text, integer, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";

export const usageLedger = sqliteTable(
  "usage_ledger",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    emailsSent: integer("emails_sent").notNull().default(0),
    totalCostMicros: text("total_cost_micros").notNull().default("0"),
    planIncludedVolume: integer("plan_included_volume").notNull().default(0),
    overageCount: integer("overage_count").notNull().default(0),
    overageChargedAt: text("overage_charged_at"),
    paddleTransactionId: text("paddle_transaction_id"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniquePeriod: unique().on(table.organizationId, table.periodStart),
    periodIdx: index("usage_ledger_period_idx").on(table.periodStart),
  }),
);

export const usageLedgerRelations = relations(usageLedger, ({ one }) => ({
  organization: one(organizations, {
    fields: [usageLedger.organizationId],
    references: [organizations.id],
  }),
}));

export type UsageLedgerEntry = typeof usageLedger.$inferSelect;
export type NewUsageLedgerEntry = typeof usageLedger.$inferInsert;
