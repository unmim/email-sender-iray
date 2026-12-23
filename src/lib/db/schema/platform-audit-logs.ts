import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { user } from "./auth";

/**
 * Platform-level audit trail.
 *
 * The organization-scoped `audit_logs` table requires an `organization_id`,
 * which platform operations do not have — a password recovery issued for a
 * user who never created an organization has no organization to write to.
 * This table records operator actions that are not scoped to a single
 * organization. Metadata only: it never holds a token, a password or any
 * other secret.
 */
export const platformAuditLogs = sqliteTable(
  "platform_audit_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    actorType: text("actor_type", { length: 16 }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    action: text("action", { length: 100 }).notNull(),
    targetType: text("target_type", { length: 50 }),
    targetId: text("target_id"),
    metadata: text("metadata").default("{}"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    actionCreatedIdx: index("platform_audit_logs_action_created_idx").on(
      table.action,
      table.createdAt,
    ),
  }),
);

export const platformAuditLogsRelations = relations(platformAuditLogs, ({ one }) => ({
  actorUser: one(user, {
    fields: [platformAuditLogs.actorUserId],
    references: [user.id],
  }),
}));

export type PlatformAuditLog = typeof platformAuditLogs.$inferSelect;
export type NewPlatformAuditLog = typeof platformAuditLogs.$inferInsert;
