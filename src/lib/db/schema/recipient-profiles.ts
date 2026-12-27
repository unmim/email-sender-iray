import { sqliteTable, text, unique, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";

export const recipientProfiles = sqliteTable(
  "recipient_profiles",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name", { length: 120 }).notNull(),
    purpose: text("purpose", { length: 500 }),
    preferences: text("preferences", { length: 2000 }),
    tone: text("tone", { length: 300 }),
    instructions: text("instructions", { length: 2000 }),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrgName: unique().on(table.organizationId, table.name),
    orgIdx: index("recipient_profiles_org_idx").on(table.organizationId),
  }),
);

export const recipientProfilesRelations = relations(recipientProfiles, ({ one }) => ({
  organization: one(organizations, {
    fields: [recipientProfiles.organizationId],
    references: [organizations.id],
  }),
}));

export type RecipientProfile = typeof recipientProfiles.$inferSelect;
export type NewRecipientProfile = typeof recipientProfiles.$inferInsert;
