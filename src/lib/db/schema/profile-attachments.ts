import { sqliteTable, text, index, integer } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { recipientProfiles } from "./recipient-profiles";

/**
 * Image attachments for a recipient profile (Phase FB).
 *
 * Only metadata lives in D1 — the file bytes are encrypted and stored in the
 * `ATTACHMENTS` R2 bucket under a server-derived key. `allowed_providers` is
 * the per-file consent list (FB.2): the file is never sent to a provider
 * that is not listed here.
 */
export const profileAttachments = sqliteTable(
  "profile_attachments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => recipientProfiles.id, { onDelete: "cascade" }),
    fileName: text("file_name", { length: 120 }).notNull(),
    mimeType: text("mime_type", { length: 60 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    storageKey: text("storage_key", { length: 300 }).notNull(),
    allowedProviders: text("allowed_providers").notNull().default("[]"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    orgIdx: index("profile_attachments_org_idx").on(table.organizationId),
    profileIdx: index("profile_attachments_profile_idx").on(table.profileId),
  }),
);

export const profileAttachmentsRelations = relations(profileAttachments, ({ one }) => ({
  organization: one(organizations, {
    fields: [profileAttachments.organizationId],
    references: [organizations.id],
  }),
  profile: one(recipientProfiles, {
    fields: [profileAttachments.profileId],
    references: [recipientProfiles.id],
  }),
}));

export type ProfileAttachment = typeof profileAttachments.$inferSelect;
export type NewProfileAttachment = typeof profileAttachments.$inferInsert;
