import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";

type D1Binding = Parameters<typeof drizzle>[0];

/**
 * Reads a property from a native D1 object and, for methods, returns them
 * bound to that object.
 *
 * The Cloudflare runtime implements `D1Database` and `D1PreparedStatement`
 * with private class fields (`#alwaysPrimarySession`, `#dbSession`). A method
 * that is invoked with any other receiver than the real instance fails the
 * private-field brand check with
 * "Cannot read private member #alwaysPrimarySession from an object whose class
 * did not declare it". A `Proxy` wrapper is such a foreign receiver, so every
 * native method has to keep the real instance as its `this`.
 */
function readBound(target: object, prop: PropertyKey): unknown {
  const value: unknown = Reflect.get(target, prop, target);
  if (typeof value !== "function") {
    return value;
  }
  return (value as (...args: never[]) => unknown).bind(target);
}

function wrapD1ForDates(d1: D1Binding): D1Binding {
  return new Proxy(d1, {
    get(target, prop) {
      if (prop === "prepare") {
        return (query: string) => {
          const stmt = target.prepare(query);
          return new Proxy(stmt, {
            get(stmtTarget, stmtProp) {
              if (stmtProp === "bind") {
                return (...params: unknown[]) => {
                  const converted = params.map((p) => (p instanceof Date ? p.toISOString() : p));
                  return stmtTarget.bind(...converted);
                };
              }
              return readBound(stmtTarget, stmtProp);
            },
          });
        };
      }
      return readBound(target, prop);
    },
  });
}

export function createD1Db(d1: D1Binding): DrizzleD1Database<typeof schema> {
  return drizzle(wrapD1ForDates(d1), { schema });
}

export type D1Db = DrizzleD1Database<typeof schema>;
