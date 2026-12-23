import { describe, it, expect } from "vitest";
import { recordPlatformAudit } from "@/lib/platform-audit";
import { mockDb } from "../actions/_db-mock";

describe("recordPlatformAudit", () => {
  it("stores the event with defaults for the optional fields", async () => {
    const { db, values } = mockDb({ insertRows: [{ id: "audit_001" }] });

    const result = await recordPlatformAudit(db, {
      actorType: "system",
      action: "admin.password_reset_completed",
    });

    expect(result).toEqual({ id: "audit_001" });
    expect(values.mock.calls[0]?.[0]).toEqual({
      actorType: "system",
      actorUserId: null,
      action: "admin.password_reset_completed",
      targetType: null,
      targetId: null,
      metadata: "{}",
      ipAddress: null,
      userAgent: null,
    });
  });

  it("serializes the metadata and keeps the request context", async () => {
    const { db, values } = mockDb({ insertRows: [{ id: "audit_002" }] });

    await recordPlatformAudit(db, {
      actorType: "user",
      actorUserId: "user_admin",
      action: "admin.password_reset_issued",
      targetType: "user",
      targetId: "user_001",
      metadata: { email: "member@esiray.test", expiresAt: "2026-11-16T10:30:00.000Z" },
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });

    const payload = values.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(JSON.parse(payload.metadata as string)).toEqual({
      email: "member@esiray.test",
      expiresAt: "2026-11-16T10:30:00.000Z",
    });
    expect(payload).toMatchObject({
      actorUserId: "user_admin",
      targetType: "user",
      targetId: "user_001",
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });
  });

  it("throws when the database returns no row", async () => {
    const { db } = mockDb({ insertRows: [] });

    await expect(
      recordPlatformAudit(db, { actorType: "user", action: "admin.password_reset_issued" }),
    ).rejects.toThrow("Failed to create platform audit log");
  });
});
