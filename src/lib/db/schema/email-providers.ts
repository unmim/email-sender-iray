import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { providerCatalog } from "./provider-catalog";
import { sendAttempts } from "./send-attempts";

export const emailProviders = sqliteTable(
  "email_providers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    providerId: text("provider_id")
      .notNull()
      .references(() => providerCatalog.id, { onDelete: "restrict" }),
    displayName: text("display_name", { length: 255 }).notNull(),
    encryptedCredentials: text("encrypted_credentials").notNull(),
    encryptedWebhookSecret: text("encrypted_webhook_secret"),
    encryptionKeyVersion: integer("encryption_key_version").notNull().default(1),
    isEnabled: integer("is_enabled", { mode: "boolean" }).notNull().default(true),
    priority: integer("priority").notNull().default(100),
    costPerEmailMicros: text("cost_per_email_micros").default("0"),
    costOverrideMicros: text("cost_override_micros"),
    dailyLimit: integer("daily_limit"),
    monthlyLimit: integer("monthly_limit"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    orgIdx: index("email_providers_org_idx").on(table.organizationId),
  }),
);

export const providerHealth = sqliteTable("provider_health", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  emailProviderId: text("email_provider_id")
    .notNull()
    .unique()
    .references(() => emailProviders.id, { onDelete: "cascade" }),
  status: text("status", { length: 16 }).notNull().default("healthy"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  lastFailureAt: text("last_failure_at"),
  lastSuccessAt: text("last_success_at"),
  circuitOpenUntil: text("circuit_open_until"),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const emailProvidersRelations = relations(emailProviders, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [emailProviders.organizationId],
    references: [organizations.id],
  }),
  provider: one(providerCatalog, {
    fields: [emailProviders.providerId],
    references: [providerCatalog.id],
  }),
  health: one(providerHealth),
  sendAttempts: many(sendAttempts),
}));

export const providerHealthRelations = relations(providerHealth, ({ one }) => ({
  emailProvider: one(emailProviders, {
    fields: [providerHealth.emailProviderId],
    references: [emailProviders.id],
  }),
}));

export type EmailProvider = typeof emailProviders.$inferSelect;
export type NewEmailProvider = typeof emailProviders.$inferInsert;
export type ProviderHealth = typeof providerHealth.$inferSelect;
export type NewProviderHealth = typeof providerHealth.$inferInsert;
