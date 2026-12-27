import { describe, it, expect } from "vitest";
import { parseRoles, isAdmin, isOrgAdmin, serialize } from "../../src/actions/_lib/utils";

describe("parseRoles", () => {
  it("returns empty array for null/undefined", () => {
    expect(parseRoles(null)).toEqual([]);
    expect(parseRoles(undefined)).toEqual([]);
    expect(parseRoles("")).toEqual([]);
  });

  it("returns array for comma-separated string", () => {
    expect(parseRoles("admin")).toEqual(["admin"]);
    expect(parseRoles("admin,user")).toEqual(["admin", "user"]);
    expect(parseRoles(" admin , user , owner ")).toEqual(["admin", "user", "owner"]);
  });

  it("returns array as-is if already array", () => {
    expect(parseRoles(["admin"])).toEqual(["admin"]);
    expect(parseRoles(["admin", "user"])).toEqual(["admin", "user"]);
  });

  it("handles empty string after trim", () => {
    expect(parseRoles(" , ")).toEqual(["", ""]);
  });
});

describe("isAdmin", () => {
  it("returns true for admin user", () => {
    expect(isAdmin({ role: "admin" })).toBe(true);
    expect(isAdmin({ role: "admin,user" })).toBe(true);
  });

  it("returns false for non-admin user", () => {
    expect(isAdmin({ role: "user" })).toBe(false);
    expect(isAdmin({ role: "owner" })).toBe(false);
  });

  it("returns false for null/undefined user", () => {
    expect(isAdmin(null)).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
    expect(isAdmin({})).toBe(false);
  });

  it("returns false for user with no role", () => {
    expect(isAdmin({ role: null })).toBe(false);
    expect(isAdmin({ role: "" })).toBe(false);
  });
});

describe("isOrgAdmin", () => {
  it("returns true for owner", () => {
    expect(isOrgAdmin({ role: "owner" })).toBe(true);
  });

  it("returns true for admin", () => {
    expect(isOrgAdmin({ role: "admin" })).toBe(true);
  });

  it("returns false for member", () => {
    expect(isOrgAdmin({ role: "member" })).toBe(false);
  });

  it("returns false for null/undefined", () => {
    expect(isOrgAdmin(null)).toBe(false);
    expect(isOrgAdmin(undefined)).toBe(false);
  });
});

describe("serialize", () => {
  it("serializes plain objects", () => {
    expect(serialize({ a: 1, b: "hello" })).toEqual({ a: 1, b: "hello" });
  });

  it("converts Date to ISO string", () => {
    const date = new Date("2025-01-15T10:30:00.000Z");
    const result = serialize({ createdAt: date }) as Record<string, unknown>;
    expect(result.createdAt).toBe("2025-01-15T10:30:00.000Z");
  });

  it("handles nested Dates", () => {
    const date = new Date("2025-06-01T00:00:00.000Z");
    const result = serialize({ user: { createdAt: date } }) as Record<
      string,
      Record<string, unknown>
    >;
    expect(result.user!.createdAt).toBe("2025-06-01T00:00:00.000Z");
  });

  it("handles arrays", () => {
    const date = new Date("2025-01-01T00:00:00.000Z");
    const result = serialize([{ createdAt: date }, { createdAt: date }]) as Array<
      Record<string, unknown>
    >;
    expect(result[0]!.createdAt).toBe("2025-01-01T00:00:00.000Z");
  });

  it("handles null", () => {
    expect(serialize(null)).toBe(null);
  });

  it("throws for undefined", () => {
    expect(() => serialize(undefined)).toThrow();
  });

  it("strips functions", () => {
    const result = serialize({ fn: () => {}, a: 1 }) as Record<string, unknown>;
    expect(result).toEqual({ a: 1 });
  });
});
