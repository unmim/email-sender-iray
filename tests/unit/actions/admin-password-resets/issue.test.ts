import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn(() => ({ __db: true })) }));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/_lib/platform-audit", () => ({
  recordPlatformAuditEvent: vi.fn(),
}));

vi.mock("@/lib/app-url", () => ({
  getAppOrigin: vi.fn(() => "https://esiray.test"),
  buildAppUrl: vi.fn(),
}));

vi.mock("@/lib/admin-password-resets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-password-resets")>();
  return { ...actual, createAdminPasswordReset: vi.fn() };
});

import { requireAdmin } from "@/lib/services/auth";
import { recordPlatformAuditEvent } from "@/actions/_lib/platform-audit";
import { getAppOrigin } from "@/lib/app-url";
import { createAdminPasswordReset } from "@/lib/admin-password-resets";
import { AuthorizationError, ValidationError } from "@/domain/errors";
import { issueAdminPasswordReset } from "@/actions/admin-password-resets/issue";

const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedAudit = vi.mocked(recordPlatformAuditEvent);
const mockedOrigin = vi.mocked(getAppOrigin);
const mockedCreate = vi.mocked(createAdminPasswordReset);

const TOKEN = "b".repeat(64);

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_admin", email: "admin@esiray.test", name: "Admin", role: "admin" },
    session: { id: "sess_admin" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("issueAdminPasswordReset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    mockedOrigin.mockReturnValue("https://esiray.test");
    mockedCreate.mockResolvedValue({
      userId: "user_001",
      email: "member@esiray.test",
      token: TOKEN,
      expiresAt: "2026-11-16T10:30:00.000Z",
    });
  });

  it("issues a single-use link and audits metadata without the token", async () => {
    const result = await issueAdminPasswordReset({
      email: "  Member@ESIray.test ",
      reason: "Verified by replying to the account address",
    });

    expect(mockedCreate).toHaveBeenCalledWith(expect.anything(), {
      email: "member@esiray.test",
      actorUserId: "user_admin",
      reason: "Verified by replying to the account address",
    });
    expect(result).toEqual({
      email: "member@esiray.test",
      url: `https://esiray.test/reset-password/support?token=${TOKEN}`,
      expiresAt: "2026-11-16T10:30:00.000Z",
      expiresInMinutes: 30,
    });

    expect(mockedAudit).toHaveBeenCalledTimes(1);
    const auditEvent = mockedAudit.mock.calls[0]?.[0];
    expect(auditEvent).toMatchObject({
      actorType: "user",
      actorUserId: "user_admin",
      action: "admin.password_reset_issued",
      targetType: "user",
      targetId: "user_001",
      metadata: { email: "member@esiray.test", expiresAt: "2026-11-16T10:30:00.000Z" },
    });
    expect(JSON.stringify(auditEvent)).not.toContain(TOKEN);
  });

  it("rejects a caller who is not a platform admin — no link, no audit", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));

    await expect(
      issueAdminPasswordReset({ email: "member@esiray.test", reason: "Verified" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("rejects an invalid email address before doing any work", async () => {
    await expect(
      issueAdminPasswordReset({ email: "not-an-email", reason: "Verified" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("requires a verification note", async () => {
    await expect(
      issueAdminPasswordReset({ email: "member@esiray.test", reason: "   " }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it("rejects a verification note longer than 500 characters", async () => {
    await expect(
      issueAdminPasswordReset({ email: "member@esiray.test", reason: "x".repeat(501) }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it("refuses to issue a link when the application URL is not configured", async () => {
    mockedOrigin.mockReturnValue(null);

    await expect(
      issueAdminPasswordReset({ email: "member@esiray.test", reason: "Verified" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it("maps a missing account to the same validation error the service raised", async () => {
    mockedCreate.mockRejectedValue(
      new ValidationError("No account exists for that email address."),
    );

    await expect(
      issueAdminPasswordReset({ email: "ghost@esiray.test", reason: "Verified" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("rethrows unexpected errors unchanged", async () => {
    const boom = new Error("D1 unavailable");
    mockedCreate.mockRejectedValue(boom);

    await expect(
      issueAdminPasswordReset({ email: "member@esiray.test", reason: "Verified" }),
    ).rejects.toBe(boom);
  });
});
