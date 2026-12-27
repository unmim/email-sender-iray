import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { requireAdmin } from "@/lib/services/auth";
import { AuthorizationError } from "@/domain/errors";
import { mockDb } from "../_db-mock";
import { listAdminPasswordResets } from "@/actions/admin-password-resets/list";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_admin", email: "admin@esiray.test", name: "Admin", role: "admin" },
    session: { id: "sess_admin" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

const ROWS = [
  {
    id: "reset_active",
    email: "active@esiray.test",
    issuedByEmail: "admin@esiray.test",
    reason: "Verified by phone",
    createdAt: "2026-11-16T10:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    usedAt: null,
    revokedAt: null,
  },
  {
    id: "reset_used",
    email: "used@esiray.test",
    issuedByEmail: "admin@esiray.test",
    reason: null,
    createdAt: "2026-11-16T09:00:00.000Z",
    expiresAt: "2026-11-16T09:30:00.000Z",
    usedAt: "2026-11-16T09:10:00.000Z",
    revokedAt: null,
  },
  {
    id: "reset_revoked",
    email: "revoked@esiray.test",
    issuedByEmail: null,
    reason: "Superseded",
    createdAt: "2026-11-16T08:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    usedAt: null,
    revokedAt: "2026-11-16T08:05:00.000Z",
  },
  {
    id: "reset_expired",
    email: "expired@esiray.test",
    issuedByEmail: "admin@esiray.test",
    reason: "Verified by phone",
    createdAt: "2026-11-15T08:00:00.000Z",
    expiresAt: "2020-01-01T00:00:00.000Z",
    usedAt: null,
    revokedAt: null,
  },
];

describe("listAdminPasswordResets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    mockedGetDb.mockReturnValue(mockDb({ selectRows: [ROWS] }).db);
  });

  it("rejects a caller who is not a platform admin before querying", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));

    await expect(listAdminPasswordResets()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("returns metadata for each link and never a token", async () => {
    const rows = await listAdminPasswordResets();

    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.status)).toEqual(["active", "used", "revoked", "expired"]);
    expect(rows[0]).toEqual({
      id: "reset_active",
      email: "active@esiray.test",
      issuedByEmail: "admin@esiray.test",
      reason: "Verified by phone",
      createdAt: "2026-11-16T10:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      usedAt: null,
      revokedAt: null,
      status: "active",
    });
    expect(Object.keys(rows[0] ?? {})).not.toContain("token");
    expect(JSON.stringify(rows)).not.toContain("token");
  });

  it("treats a missing issuer or note as null instead of undefined", async () => {
    const rows = await listAdminPasswordResets();

    expect(rows[2]).toMatchObject({ issuedByEmail: null, reason: "Superseded" });
    expect(rows[1]).toMatchObject({ reason: null });
  });

  it("clamps the requested limit into a safe range", async () => {
    const { db, history } = mockDb({ selectRows: [ROWS] });
    mockedGetDb.mockReturnValue(db);

    await listAdminPasswordResets(0);
    await listAdminPasswordResets(10_000);

    const limits = history
      .filter((entry) => entry.method === "limit")
      .map((entry) => entry.args[0]);
    expect(limits).toEqual([1, 100]);
  });
});
