import { sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import {
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_IDS,
  AI_PROVIDER_OPENAI,
} from "../../ai/catalog";

export {
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_OPENAI,
};

export const AI_SETTINGS_MODES = ["disabled", "ask", "allow"] as const;

export const AI_SETTINGS_PROVIDERS = AI_PROVIDER_IDS;

export type AiSettingsMode = (typeof AI_SETTINGS_MODES)[number];
export type AiSettingsProvider = (typeof AI_SETTINGS_PROVIDERS)[number];

export const aiSettings = sqliteTable(
  "ai_settings",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mode: text("mode", { length: 16 }).notNull().default("disabled"),
    provider: text("provider", { length: 50 }).notNull().default(AI_PROVIDER_BUILTIN),
    model: text("model", { length: 100 }),
    fallbackModels: text("fallback_models").notNull().default("[]"),
    allowedProfileIds: text("allowed_profile_ids").notNull().default("[]"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniqueOrg: unique().on(table.organizationId),
  }),
);

export const aiSettingsRelations = relations(aiSettings, ({ one }) => ({
  organization: one(organizations, {
    fields: [aiSettings.organizationId],
    references: [organizations.id],
  }),
}));

export type AiSettings = typeof aiSettings.$inferSelect;
export type NewAiSettings = typeof aiSettings.$inferInsert;
