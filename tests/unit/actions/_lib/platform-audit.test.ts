import { describe, it, expect, vi, beforeEach } from "vitest";

const { headersMock } = vi.hoisted(() => ({ headersMock: vi.fn() }));

vi.mock("next/headers", () => ({ headers: headersMock }));

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn(() => ({ __db: true })) }));

vi.mock("@/lib/platform-audit", () => ({ recordPlatformAudit: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { recordPlatformAudit } from "@/lib/platform-audit";
import { recordPlatformAuditEvent } from "@/actions/_lib/platform-audit";
import { resolveRequestContext } from "@/actions/_lib/request-context";

const mockedGetDb = vi.mocked(getDb);
const mockedWrite = vi.mocked(recordPlatformAudit);

const DB = { __db: true } as never;

function stubHeaders(values: Record<string, string>): void {
  headersMock.mockResolvedValue({
    get: (name: string) => values[name] ?? null,
  });
}

describe("resolveRequestContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prefers cf-connecting-ip and reads the user agent", async () => {
    stubHeaders({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.1, 198.51.100.2",
      "user-agent": "Mozilla/5.0",
    });

    await expect(resolveRequestContext()).resolves.toEqual({
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });
  });

  it("falls back to the first x-forwarded-for address", async () => {
    stubHeaders({ "x-forwarded-for": "198.51.100.1, 198.51.100.2" });

    await expect(resolveRequestContext()).resolves.toEqual({
      ipAddress: "198.51.100.1",
      userAgent: null,
    });
  });

  it("returns nulls when the request context is unavailable", async () => {
    headersMock.mockRejectedValue(new Error("outside a request scope"));

    await expect(resolveRequestContext()).resolves.toEqual({
      ipAddress: null,
      userAgent: null,
    });
  });
});

describe("recordPlatformAuditEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubHeaders({ "cf-connecting-ip": "203.0.113.7", "user-agent": "Mozilla/5.0" });
    mockedGetDb.mockReturnValue(DB);
    mockedWrite.mockResolvedValue({ id: "audit_001" } as never);
  });

  it("writes the event with the resolved request context", async () => {
    await recordPlatformAuditEvent({
      actorType: "user",
      actorUserId: "user_admin",
      action: "admin.password_reset_issued",
      targetType: "user",
      targetId: "user_001",
      metadata: { email: "member@esiray.test" },
    });

    expect(mockedWrite).toHaveBeenCalledWith(DB, {
      actorType: "user",
      actorUserId: "user_admin",
      action: "admin.password_reset_issued",
      targetType: "user",
      targetId: "user_001",
      metadata: { email: "member@esiray.test" },
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });
  });

  it("keeps an explicitly supplied request context", async () => {
    await recordPlatformAuditEvent({
      actorType: "system",
      action: "admin.password_reset_completed",
      ipAddress: "192.0.2.10",
      userAgent: "worker",
    });

    expect(mockedWrite).toHaveBeenCalledWith(
      DB,
      expect.objectContaining({ ipAddress: "192.0.2.10", userAgent: "worker" }),
    );
  });

  it("never fails the operation when the audit write fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockedWrite.mockRejectedValue(new Error("D1 unavailable"));

    await expect(
      recordPlatformAuditEvent({ actorType: "user", action: "admin.password_reset_issued" }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("admin.password_reset_issued"),
      "D1 unavailable",
    );
    warn.mockRestore();
  });

  it("logs non-Error failures without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockedWrite.mockRejectedValue("string failure");

    await expect(
      recordPlatformAuditEvent({ actorType: "user", action: "admin.password_reset_issued" }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
