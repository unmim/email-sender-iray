import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { user } from "./auth";

export const dataContributionConsents = sqliteTable("data_contribution_consents", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id")
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: "cascade" }),
  consentVersion: text("consent_version", { length: 16 }).notNull().default("v1"),
  consentedAt: text("consented_at"),
  revokedAt: text("revoked_at"),
  consentedByUserId: text("consented_by_user_id").references(() => user.id, {
    onDelete: "set null",
  }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const dataContributionConsentsRelations = relations(dataContributionConsents, ({ one }) => ({
  organization: one(organizations, {
    fields: [dataContributionConsents.organizationId],
    references: [organizations.id],
  }),
  consentedBy: one(user, {
    fields: [dataContributionConsents.consentedByUserId],
    references: [user.id],
  }),
}));

export type DataContributionConsent = typeof dataContributionConsents.$inferSelect;
export type NewDataContributionConsent = typeof dataContributionConsents.$inferInsert;
