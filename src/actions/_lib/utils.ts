export function parseRoles(roleField: string | string[] | null | undefined): string[] {
  if (!roleField) return [];
  if (Array.isArray(roleField)) return roleField;
  return roleField.split(",").map((r) => r.trim());
}

export function isAdmin(user: { role?: string | null } | null | undefined): boolean {
  const roles = parseRoles(user?.role);
  return roles.includes("admin");
}

export function isOrgAdmin(membership: { role?: string } | null | undefined): boolean {
  return membership?.role === "owner" || membership?.role === "admin";
}

/**
 * A JSON-serializable value: `Date` becomes `string`, functions and `undefined`
 * are dropped, everything else is preserved recursively.
 */
export type Jsonify<T> = T extends Date
  ? string
  : T extends (...args: never[]) => unknown
    ? never
    : T extends Array<infer U>
      ? Array<Jsonify<U>>
      : T extends object
        ? { [K in keyof T]: Jsonify<T[K]> }
        : T;

export function serialize<T>(data: T): Jsonify<T> {
  if (data === undefined) {
    throw new Error("Cannot serialize undefined");
  }

  if (data === null) return null as Jsonify<T>;

  if (data instanceof Date) return (data as Date).toISOString() as Jsonify<T>;

  if (typeof data === "function") {
    return undefined as Jsonify<T>;
  }

  if (Array.isArray(data)) {
    return (data as unknown[])
      .map((item) => serialize(item))
      .filter((item) => item !== undefined) as unknown as Jsonify<T>;
  }

  if (typeof data === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      const serialized = serialize(value);
      if (serialized !== undefined) {
        result[key] = serialized;
      }
    }
    return result as Jsonify<T>;
  }

  return data as Jsonify<T>;
}

/**
 * Type-safe `JSON.parse` with a fallback. Never returns `any`.
 */
export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
