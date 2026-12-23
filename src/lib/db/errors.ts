/**
 * Walk an error and its `cause` chain looking for a substring.
 * D1/Drizzle wraps the real SQLite error inside DrizzleQueryError's `cause`.
 */
function errorChainContains(error: unknown, needle: string): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !visited.has(current)) {
    visited.add(current);
    if (current.message.includes(needle)) {
      return true;
    }
    current = (current as Error & { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Detect SQLite UNIQUE constraint violation errors from D1/Drizzle.
 * These surface as Error with "UNIQUE constraint failed" in the message
 * or in the wrapped cause chain (DrizzleQueryError -> D1_ERROR).
 */
export function isUniqueConstraintViolation(error: unknown): boolean {
  return errorChainContains(error, "UNIQUE constraint failed");
}

/**
 * Detect SQLite FOREIGN KEY constraint violation errors from D1/Drizzle.
 * These surface as Error with "FOREIGN KEY constraint failed" in the message
 * or in the wrapped cause chain (DrizzleQueryError -> D1_ERROR).
 */
export function isForeignKeyConstraintViolation(error: unknown): boolean {
  return errorChainContains(error, "FOREIGN KEY constraint failed");
}
