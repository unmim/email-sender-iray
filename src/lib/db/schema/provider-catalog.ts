import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { emailProviders } from "./email-providers";

export const providerCatalog = sqliteTable("provider_catalog", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  slug: text("slug", { length: 50 }).notNull().unique(),
  displayName: text("display_name", { length: 255 }).notNull(),
  iconUrl: text("icon_url"),
  baseCostPerEmailMicros: text("base_cost_per_email_micros").default("0"),
  capabilities: text("capabilities").default("{}"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const providerCatalogRelations = relations(providerCatalog, ({ many }) => ({
  orgConnections: many(emailProviders),
}));

export type ProviderCatalogEntry = typeof providerCatalog.$inferSelect;
export type NewProviderCatalogEntry = typeof providerCatalog.$inferInsert;
