import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { subscriptions } from "./subscriptions";

export const plans = sqliteTable("plans", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  slug: text("slug", { length: 50 }).notNull().unique(),
  name: text("name", { length: 255 }).notNull(),
  priceMicros: text("price_micros").notNull().default("0"),
  includedVolume: integer("included_volume").notNull().default(1000),
  overagePricePerEmailMicros: text("overage_price_per_email_micros").default("0"),
  features: text("features").default("{}"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const plansRelations = relations(plans, ({ many }) => ({
  subscriptions: many(subscriptions),
}));

export type Plan = typeof plans.$inferSelect;
export type NewPlan = typeof plans.$inferInsert;
