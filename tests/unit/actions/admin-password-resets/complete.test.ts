import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn(() => ({ __db: true })) }));

vi.mock("@/actions/_lib/platform-audit", () => ({
  recordPlatformAuditEvent: vi.fn(),
}));

vi.mock("@/lib/admin-password-resets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-password-resets")>();
  return { ...actual, consumeAdminPasswordReset: vi.fn() };
});

import { recordPlatformAuditEvent } from "@/actions/_lib/platform-audit";
import { consumeAdminPasswordReset } from "@/lib/admin-password-resets";
import { ConflictError, ValidationError } from "@/domain/errors";
import { completeAdminPasswordReset } from "@/actions/admin-password-resets/complete";

const mockedAudit = vi.mocked(recordPlatformAuditEvent);
const mockedConsume = vi.mocked(consumeAdminPasswordReset);

const TOKEN = "c".repeat(64);

describe("completeAdminPasswordReset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedConsume.mockResolvedValue({ userId: "user_001", email: "member@esiray.test" });
  });

  it("sets the password and audits the completion without the password", async () => {
    const result = await completeAdminPasswordReset({
      token: TOKEN,
      newPassword: "a-new-password",
    });

    expect(mockedConsume).toHaveBeenCalledWith(expect.anything(), {
      token: TOKEN,
      newPassword: "a-new-password",
    });
    expect(result).toEqual({ email: "member@esiray.test" });

    expect(mockedAudit).toHaveBeenCalledTimes(1);
    const auditEvent = mockedAudit.mock.calls[0]?.[0];
    expect(auditEvent).toMatchObject({
      actorType: "user",
      action: "admin.password_reset_completed",
      targetType: "user",
      targetId: "user_001",
      metadata: { email: "member@esiray.test" },
    });
    expect(JSON.stringify(auditEvent)).not.toContain("a-new-password");
    expect(JSON.stringify(auditEvent)).not.toContain(TOKEN);
  });

  it("surfaces an expired or reused link as a conflict and records no completion", async () => {
    mockedConsume.mockRejectedValue(
      new ConflictError("This recovery link is invalid or has expired."),
    );

    await expect(
      completeAdminPasswordReset({ token: TOKEN, newPassword: "a-new-password" }),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });

    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("surfaces a weak password as a validation error", async () => {
    mockedConsume.mockRejectedValue(
      new ValidationError("Password must be at least 8 characters long."),
    );

    await expect(
      completeAdminPasswordReset({ token: TOKEN, newPassword: "short" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("rethrows unexpected errors unchanged", async () => {
    const boom = new Error("D1 unavailable");
    mockedConsume.mockRejectedValue(boom);

    await expect(
      completeAdminPasswordReset({ token: TOKEN, newPassword: "a-new-password" }),
    ).rejects.toBe(boom);
  });
});
