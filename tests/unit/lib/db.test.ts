import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("drizzle-orm/d1", () => ({
  drizzle: vi.fn(() => ({ tag: "drizzle" })),
}));

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { drizzle } from "drizzle-orm/d1";
import { env } from "cloudflare:workers";
import { getDb } from "@/lib/db/db";

const mockedDrizzle = vi.mocked(drizzle);

type MockMethod = Mock<(...args: never[]) => unknown>;

interface StatementProxy {
  bind: (...params: unknown[]) => unknown;
  first: MockMethod;
  all: MockMethod;
  run: MockMethod;
}

interface BindingProxy {
  prepare: (query: string) => StatementProxy;
  dump: MockMethod;
}

type BindSpy = ReturnType<typeof vi.fn> & ((...params: unknown[]) => unknown);

let bindSpy: BindSpy;
let prepareSpy: MockMethod;
let statement: StatementProxy;
let dumpFn: MockMethod;

function setupBinding(): {
  binding: BindingProxy;
  prepareSpy: MockMethod;
  bindSpy: BindSpy;
  statement: StatementProxy;
  dumpFn: MockMethod;
} {
  getDb();
  const call = mockedDrizzle.mock.calls[0] as unknown as [BindingProxy];
  if (!call) throw new Error("drizzle was not called");
  return {
    binding: call[0],
    prepareSpy,
    bindSpy,
    statement,
    dumpFn,
  };
}

describe("getDb date wrapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bindSpy = vi.fn().mockReturnThis() as BindSpy;
    statement = {
      bind: bindSpy,
      first: vi.fn<(...args: never[]) => unknown>(),
      all: vi.fn<(...args: never[]) => unknown>(),
      run: vi.fn<(...args: never[]) => unknown>(),
    };
    prepareSpy = vi.fn<(...args: never[]) => unknown>().mockReturnValue(statement);
    dumpFn = vi.fn<(...args: never[]) => unknown>();
    env.DB = {
      prepare: prepareSpy,
      dump: dumpFn,
      batch: vi.fn(),
    } as unknown as typeof env.DB;
  });

  it("returns the drizzle client built from the env DB binding", () => {
    const db = getDb();
    expect(mockedDrizzle).toHaveBeenCalledTimes(1);
    expect(db).toEqual({ tag: "drizzle" });
  });

  it("converts Date params to ISO strings before bind", () => {
    const { binding, prepareSpy, bindSpy } = setupBinding();

    const stmt = binding.prepare("INSERT INTO sessions VALUES (?, ?)");
    const date = new Date("2026-09-01T12:34:56.789Z");
    stmt.bind(date, "session_token");

    expect(prepareSpy).toHaveBeenCalledWith("INSERT INTO sessions VALUES (?, ?)");
    expect(bindSpy).toHaveBeenCalledWith("2026-09-01T12:34:56.789Z", "session_token");
    expect(date).toBeInstanceOf(Date);
  });

  it("converts multiple Date params in one bind call", () => {
    const { binding, bindSpy } = setupBinding();

    const stmt = binding.prepare("UPDATE t SET a = ?, b = ?");
    stmt.bind(new Date("2026-01-15T00:00:00.000Z"), new Date("2026-02-15T00:00:00.000Z"));

    expect(bindSpy).toHaveBeenCalledWith("2026-01-15T00:00:00.000Z", "2026-02-15T00:00:00.000Z");
  });

  it("leaves non-Date params untouched", () => {
    const { binding, bindSpy } = setupBinding();

    const stmt = binding.prepare("SELECT ?");
    stmt.bind(null, undefined, 42, "text", true);

    expect(bindSpy).toHaveBeenCalledWith(null, undefined, 42, "text", true);
  });

  it("calls the prepared statement's own methods with the real statement as receiver", async () => {
    const { binding, statement } = setupBinding();

    const stmt = binding.prepare("SELECT 1");
    await stmt.all();

    expect(statement.all).toHaveBeenCalledTimes(1);
    expect(statement.all.mock.instances[0]).toBe(statement);
  });

  it("calls the D1 binding's own methods with the real binding as receiver", () => {
    const { binding, dumpFn } = setupBinding();

    binding.dump();

    expect(dumpFn).toHaveBeenCalledTimes(1);
    expect(dumpFn.mock.instances[0]).toBe(env.DB);
  });
});
