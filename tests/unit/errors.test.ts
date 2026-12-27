import { describe, it, expect } from "vitest";
import {
  ActionError,
  isUniqueConstraintViolation,
  isForeignKeyConstraintViolation,
} from "../../src/actions/_lib/errors";

describe("ActionError", () => {
  it("creates error with message, code, and statusCode", () => {
    const error = new ActionError("Not found", "NOT_FOUND", 404);
    expect(error.message).toBe("Not found");
    expect(error.code).toBe("NOT_FOUND");
    expect(error.statusCode).toBe(404);
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ActionError);
  });

  it("has correct name", () => {
    const error = new ActionError("test", "CODE", 500);
    expect(error.name).toBe("ActionError");
  });

  it("captures stack trace", () => {
    const error = new ActionError("test", "CODE", 500);
    expect(error.stack).toBeDefined();
    expect(error.stack).toContain("test");
  });

  it("is catchable as Error", () => {
    try {
      throw new ActionError("test", "CODE", 400);
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ActionError);
      expect((e as ActionError).code).toBe("CODE");
    }
  });
});

describe("isUniqueConstraintViolation", () => {
  it("detects SQLite UNIQUE constraint error", () => {
    const error = new Error("UNIQUE constraint failed: organizations.slug");
    expect(isUniqueConstraintViolation(error)).toBe(true);
  });

  it("detects UNIQUE constraint inside a wrapped DrizzleQueryError cause chain", () => {
    const d1Error = new Error("D1_ERROR: UNIQUE constraint failed: api_keys.key_hash");
    const wrapped = new Error('Failed query: insert into "api_keys" ... params: ...', {
      cause: d1Error,
    });
    expect(isUniqueConstraintViolation(wrapped)).toBe(true);
  });

  it("returns false for non-unique errors", () => {
    const error = new Error("Some other database error");
    expect(isUniqueConstraintViolation(error)).toBe(false);
  });

  it("returns false for non-Error values", () => {
    expect(isUniqueConstraintViolation("string")).toBe(false);
    expect(isUniqueConstraintViolation(null)).toBe(false);
    expect(isUniqueConstraintViolation(undefined)).toBe(false);
    expect(isUniqueConstraintViolation({})).toBe(false);
  });
});

describe("isForeignKeyConstraintViolation", () => {
  it("detects SQLite FOREIGN KEY constraint error", () => {
    const error = new Error(
      "D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)",
    );
    expect(isForeignKeyConstraintViolation(error)).toBe(true);
  });

  it("detects FOREIGN KEY constraint inside a wrapped DrizzleQueryError cause chain", () => {
    const d1Error = new Error(
      "D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)",
    );
    const wrapped = new Error(
      'Failed query: delete from "email_providers" where "email_providers"."id" = ? returning "id", "organization_id"',
      { cause: d1Error },
    );
    expect(isForeignKeyConstraintViolation(wrapped)).toBe(true);
  });

  it("returns false for non-FK errors", () => {
    const error = new Error("UNIQUE constraint failed: organizations.slug");
    expect(isForeignKeyConstraintViolation(error)).toBe(false);
  });

  it("returns false for non-Error values", () => {
    expect(isForeignKeyConstraintViolation("string")).toBe(false);
    expect(isForeignKeyConstraintViolation(null)).toBe(false);
    expect(isForeignKeyConstraintViolation(undefined)).toBe(false);
    expect(isForeignKeyConstraintViolation({})).toBe(false);
  });

  it("handles circular cause chains without hanging", () => {
    const a = new Error("boom");
    const b = new Error("wrapper", { cause: a });
    a.cause = b;
    expect(isForeignKeyConstraintViolation(a)).toBe(false);
  });
});
