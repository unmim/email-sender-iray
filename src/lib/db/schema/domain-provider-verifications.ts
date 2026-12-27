import { sqliteTable, text, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { sendingDomains } from "./sending-domains";
import { emailProviders } from "./email-providers";

export const domainProviderVerifications = sqliteTable(
  "domain_provider_verifications",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sendingDomainId: text("sending_domain_id")
      .notNull()
      .references(() => sendingDomains.id, { onDelete: "cascade" }),
    emailProviderId: text("email_provider_id")
      .notNull()
      .references(() => emailProviders.id, { onDelete: "cascade" }),
    status: text("status", { length: 16 }).notNull().default("pending"),
    dnsRecords: text("dns_records").default("[]"),
    lastCheckedAt: text("last_checked_at"),
    verifiedAt: text("verified_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniquePair: unique().on(table.sendingDomainId, table.emailProviderId),
    domainIdx: index("domain_provider_verifications_domain_idx").on(table.sendingDomainId),
  }),
);

export const domainProviderVerificationsRelations = relations(
  domainProviderVerifications,
  ({ one }) => ({
    domain: one(sendingDomains, {
      fields: [domainProviderVerifications.sendingDomainId],
      references: [sendingDomains.id],
    }),
    provider: one(emailProviders, {
      fields: [domainProviderVerifications.emailProviderId],
      references: [emailProviders.id],
    }),
  }),
);

export type DomainProviderVerification = typeof domainProviderVerifications.$inferSelect;
export type NewDomainProviderVerification = typeof domainProviderVerifications.$inferInsert;
