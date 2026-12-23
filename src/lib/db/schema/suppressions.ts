import { sqliteTable, text, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { emailProviders } from "./email-providers";
import { providerEvents } from "./provider-events";

export const suppressions = sqliteTable(
  "suppressions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    emailAddress: text("email_address", { length: 320 }).notNull(),
    reason: text("reason", { length: 16 }).notNull(),
    sourceProviderId: text("source_provider_id").references(() => emailProviders.id, {
      onDelete: "set null",
    }),
    sourceEventId: text("source_event_id").references(() => providerEvents.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrgEmail: unique().on(table.organizationId, table.emailAddress),
    orgIdx: index("suppressions_org_idx").on(table.organizationId),
  }),
);

export const suppressionsRelations = relations(suppressions, ({ one }) => ({
  organization: one(organizations, {
    fields: [suppressions.organizationId],
    references: [organizations.id],
  }),
  sourceProvider: one(emailProviders, {
    fields: [suppressions.sourceProviderId],
    references: [emailProviders.id],
  }),
  sourceEvent: one(providerEvents, {
    fields: [suppressions.sourceEventId],
    references: [providerEvents.id],
  }),
}));

export type Suppression = typeof suppressions.$inferSelect;
export type NewSuppression = typeof suppressions.$inferInsert;
