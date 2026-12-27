import { sqliteTable, text, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { user } from "./auth";

/**
 * Operator-issued password recovery links.
 *
 * Only the SHA-256 hash of the token is stored. The token itself is handed to
 * the platform administrator exactly once and is never written to a log, an
 * audit entry or a notification. A link is single-use (it is claimed with a
 * conditional update) and short-lived, and issuing a new link revokes every
 * earlier live link for the same user.
 */
export const adminPasswordResets = sqliteTable(
  "admin_password_resets",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    revokedAt: text("revoked_at"),
    issuedByUserId: text("issued_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    reason: text("reason", { length: 500 }),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    tokenHashIdx: uniqueIndex("admin_password_resets_token_hash_idx").on(table.tokenHash),
    userCreatedIdx: index("admin_password_resets_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  }),
);

export const adminPasswordResetsRelations = relations(adminPasswordResets, ({ one }) => ({
  user: one(user, {
    fields: [adminPasswordResets.userId],
    references: [user.id],
  }),
  issuedBy: one(user, {
    fields: [adminPasswordResets.issuedByUserId],
    references: [user.id],
    relationName: "adminPasswordResetsIssuedBy",
  }),
}));

export type AdminPasswordReset = typeof adminPasswordResets.$inferSelect;
export type NewAdminPasswordReset = typeof adminPasswordResets.$inferInsert;
