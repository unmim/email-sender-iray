import { sqliteTable, text, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { user } from "./auth";

export const organizationInvites = sqliteTable(
  "organization_invites",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email", { length: 320 }).notNull(),
    role: text("role", { length: 32 }).notNull().default("member"),
    tokenHash: text("token_hash").notNull().unique(),
    invitedByUserId: text("invited_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    expiresAt: text("expires_at").notNull(),
    acceptedAt: text("accepted_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrgEmail: unique().on(table.organizationId, table.email),
    orgIdx: index("organization_invites_org_idx").on(table.organizationId),
  }),
);

export const organizationInvitesRelations = relations(organizationInvites, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationInvites.organizationId],
    references: [organizations.id],
  }),
  invitedBy: one(user, {
    fields: [organizationInvites.invitedByUserId],
    references: [user.id],
  }),
}));

export type OrganizationInvite = typeof organizationInvites.$inferSelect;
export type NewOrganizationInvite = typeof organizationInvites.$inferInsert;
