/**
 * D1 accepts at most 100 bound parameters per query.
 *
 * A query that matches a list of ids binds one parameter per id, so any
 * lookup over a list whose length is not bounded by a small constant has to
 * be split into chunks that stay below the limit. Exceeding it fails the
 * whole query with a "too many SQL variables" error, so a single oversized
 * provider webhook batch would drop every event it contained.
 *
 * Source: https://developers.cloudflare.com/d1/platform/limits/
 */
export const D1_MAX_BOUND_PARAMETERS = 100;

/**
 * Splits a list into fixed-size chunks. An empty list yields no chunks.
 */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0) return [];
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += step) {
    chunks.push(items.slice(index, index + step));
  }
  return chunks;
}

/**
 * Splits a list of ids into chunks that fit one D1 query.
 *
 * `reservedParameters` is the number of bound parameters the query spends on
 * anything other than the ids (for example the connection or organization id).
 */
export function chunkForQuery<T>(items: readonly T[], reservedParameters = 0): T[][] {
  const available = D1_MAX_BOUND_PARAMETERS - Math.max(0, reservedParameters);
  return chunk(items, available);
}
