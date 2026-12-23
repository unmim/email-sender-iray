import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { auditLogs } from "@/lib/db/schema";

const ESCAPE_CHAR = "!";

/**
 * Builds a "contains" filter for an audit-log action.
 *
 * The dashboard labels the field "Action contains", so typing `provider` has
 * to match `provider.create` and `provider.updated` — an exact match silently
 * returned nothing. The search term is escaped before it becomes a LIKE
 * pattern, so a term that contains `%` or `_` (audit actions do contain `_`,
 * e.g. `api_key.created`) is matched literally instead of turning into a
 * wildcard.
 *
 * SQLite's LIKE is case-insensitive for ASCII, so the filter is too.
 */
export function buildActionContainsFilter(action: string): SQL {
  const escaped = action.replace(/[!%_]/g, (character) => `${ESCAPE_CHAR}${character}`);
  return sql`${auditLogs.action} like ${`%${escaped}%`} escape ${sql.raw(`'${ESCAPE_CHAR}'`)}`;
}
