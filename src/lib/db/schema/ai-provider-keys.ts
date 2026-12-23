import { sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";

export const aiProviderKeys = sqliteTable(
  "ai_provider_keys",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: text("provider", { length: 50 }).notNull(),
    encryptedApiKey: text("encrypted_api_key").notNull(),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrgProvider: unique().on(table.organizationId, table.provider),
  }),
);

export const aiProviderKeysRelations = relations(aiProviderKeys, ({ one }) => ({
  organization: one(organizations, {
    fields: [aiProviderKeys.organizationId],
    references: [organizations.id],
  }),
}));

export type AiProviderKey = typeof aiProviderKeys.$inferSelect;
export type NewAiProviderKey = typeof aiProviderKeys.$inferInsert;
