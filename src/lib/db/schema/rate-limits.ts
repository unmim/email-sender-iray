import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";

export const rateLimits = sqliteTable(
  "rate_limits",
  {
    key: text("key", { length: 128 }).notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull().default(0),
    /**
     * Window end as epoch seconds (`window_start + window_seconds`).
     * `window_start` is an index whose scale depends on the window length, so
     * it cannot be compared across differently scoped keys — `expires_at` is
     * the scale-independent expiry the retention purge deletes on.
     */
    expiresAt: integer("expires_at").notNull(),
    updatedAt: text("updated_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    keyWindowPk: primaryKey({ columns: [table.key, table.windowStart] }),
  }),
);

export type RateLimit = typeof rateLimits.$inferSelect;
export type NewRateLimit = typeof rateLimits.$inferInsert;
