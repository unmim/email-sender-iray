import { sqliteTable, text, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { domainProviderVerifications } from "./domain-provider-verifications";

export const sendingDomains = sqliteTable(
  "sending_domains",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    domain: text("domain", { length: 255 }).notNull(),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrgDomain: unique().on(table.organizationId, table.domain),
    orgIdx: index("sending_domains_org_idx").on(table.organizationId),
  }),
);

export const sendingDomainsRelations = relations(sendingDomains, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [sendingDomains.organizationId],
    references: [organizations.id],
  }),
  providerVerifications: many(domainProviderVerifications),
}));

export type SendingDomain = typeof sendingDomains.$inferSelect;
export type NewSendingDomain = typeof sendingDomains.$inferInsert;
