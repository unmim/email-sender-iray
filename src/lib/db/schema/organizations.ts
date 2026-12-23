import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizationMembers } from "./organization-members";
import { organizationInvites } from "./organization-invites";
import { apiKeys } from "./api-keys";
import { emailProviders } from "./email-providers";
import { routingRules } from "./routing-rules";
import { emailMessages } from "./email";
import { webhookEndpoints } from "./webhook-endpoints";
import { usageLedger } from "./usage-ledger";
import { subscriptions } from "./subscriptions";
import { sendingDomains } from "./sending-domains";
import { auditLogs } from "./audit-logs";
import { suppressions } from "./suppressions";
import { dataContributionConsents } from "./data-contribution-consents";
import { emailTemplates } from "./email-templates";

export const organizations = sqliteTable("organizations", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name", { length: 255 }).notNull(),
  slug: text("slug", { length: 255 }).notNull().unique(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const organizationsRelations = relations(organizations, ({ many, one }) => ({
  members: many(organizationMembers),
  invites: many(organizationInvites),
  apiKeys: many(apiKeys),
  emailProviders: many(emailProviders),
  routingRules: many(routingRules),
  emailMessages: many(emailMessages),
  webhookEndpoints: many(webhookEndpoints),
  usageLedger: many(usageLedger),
  sendingDomains: many(sendingDomains),
  auditLogs: many(auditLogs),
  suppressions: many(suppressions),
  subscription: one(subscriptions),
  dataContributionConsent: one(dataContributionConsents),
  emailTemplates: many(emailTemplates),
}));

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
