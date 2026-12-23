import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { organizations } from "./organizations";
import { user } from "./auth";
import { apiKeys } from "./api-keys";

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorType: text("actor_type", { length: 16 }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    actorApiKeyId: text("actor_api_key_id").references(() => apiKeys.id, {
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
    orgCreatedIdx: index("audit_logs_org_created_idx").on(table.organizationId, table.createdAt),
    targetIdx: index("audit_logs_target_idx").on(table.targetType, table.targetId),
    orgActionIdx: index("audit_logs_org_action_idx").on(
      table.organizationId,
      table.action,
      table.createdAt,
    ),
  }),
);

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  organization: one(organizations, {
    fields: [auditLogs.organizationId],
    references: [organizations.id],
  }),
  actorUser: one(user, {
    fields: [auditLogs.actorUserId],
    references: [user.id],
  }),
  actorApiKey: one(apiKeys, {
    fields: [auditLogs.actorApiKeyId],
    references: [apiKeys.id],
  }),
}));

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
