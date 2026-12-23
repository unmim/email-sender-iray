import { sqliteTable, text, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";
import { organizations } from "./organizations";
import { plans } from "./plans";
import { user } from "./auth";

/**
 * Manual plan grants — operator-issued entitlements for beta testers.
 *
 * A grant carries NO Paddle identifiers: it is never a billing entity, so no
 * Paddle path can ever charge it. The partial unique index keeps at most one
 * non-revoked grant per organization, so the effective plan is unambiguous.
 */
export const planGrants = sqliteTable(
  "plan_grants",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    grantedByUserId: text("granted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    revokedByUserId: text("revoked_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    reason: text("reason", { length: 500 }),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    activeOrgIdx: uniqueIndex("plan_grants_active_org_idx")
      .on(table.organizationId)
      .where(sql`${table.revokedAt} IS NULL`),
    orgCreatedIdx: index("plan_grants_org_created_idx").on(table.organizationId, table.createdAt),
  }),
);

export const planGrantsRelations = relations(planGrants, ({ one }) => ({
  organization: one(organizations, {
    fields: [planGrants.organizationId],
    references: [organizations.id],
  }),
  plan: one(plans, {
    fields: [planGrants.planId],
    references: [plans.id],
  }),
  grantedBy: one(user, {
    fields: [planGrants.grantedByUserId],
    references: [user.id],
    relationName: "planGrantsGrantedBy",
  }),
  revokedBy: one(user, {
    fields: [planGrants.revokedByUserId],
    references: [user.id],
    relationName: "planGrantsRevokedBy",
  }),
}));

export type PlanGrant = typeof planGrants.$inferSelect;
export type NewPlanGrant = typeof planGrants.$inferInsert;
