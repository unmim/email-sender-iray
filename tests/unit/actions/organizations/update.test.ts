import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { updateOrganization } from "@/actions/organizations/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string, userRole = "user"): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role,
    user: { id: "user_1", email: "member@test.com", name: "Member", role: userRole },
  } as unknown as Membership;
}

const UPDATED_ROW = {
  id: "org_001",
  name: "New Name",
  slug: "acme",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-09-23T00:00:00.000Z",
};

function mockDb(options: {
  existingSlugRows?: Record<string, unknown>[];
  updateRows?: Record<string, unknown>[];
  updateError?: Error;
}): ReturnType<typeof vi.fn> {
  const set = vi.fn().mockReturnThis();
  const returning = options.updateError
    ? vi.fn().mockRejectedValue(options.updateError)
    : vi.fn().mockResolvedValue(options.updateRows ?? [UPDATED_ROW]);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(options.existingSlugRows ?? []),
    }),
    update: vi.fn().mockReturnValue({
      set,
      where: vi.fn().mockReturnThis(),
      returning,
    }),
  } as unknown as ReturnType<typeof getDb>);
  return set;
}

function uniqueSlugError(): Error {
  const d1 = new Error("D1_ERROR: UNIQUE constraint failed: organizations.slug");
  return new Error("Failed query: update", { cause: d1 });
}

describe("updateOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDb({});
  });

  it("updates the name with trimming and refreshes updatedAt", async () => {
    const set = mockDb({ updateRows: [{ ...UPDATED_ROW, name: "New Name" }] });

    const result = await updateOrganization({
      id: "org_001",
      data: { name: "  New Name  " },
    });

    expect(result.name).toBe("New Name");
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ name: "New Name", updatedAt: expect.any(String) }),
    );
  });

  it("allows organization admins to update settings", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));

    const result = await updateOrganization({
      id: "org_001",
      data: { name: "Renamed" },
    });

    expect(result).toMatchObject({ id: "org_001" });
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateOrganization({ id: "org_001", data: { name: "Nope" } }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(updateOrganization({ id: "", data: { name: "X" } })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("throws 400 when the data object has no updatable fields", async () => {
    await expect(updateOrganization({ id: "org_001", data: {} })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("returns 409 when another organization already owns the slug", async () => {
    const set = mockDb({ existingSlugRows: [{ id: "org_other" }] });

    await expect(
      updateOrganization({ id: "org_001", data: { slug: "taken" } }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "An organization with this slug already exists",
    });
    expect(set).not.toHaveBeenCalled();
  });

  it("allows keeping the organization's own slug and lowercases it", async () => {
    const set = mockDb({ existingSlugRows: [{ id: "org_001" }] });

    const result = await updateOrganization({
      id: "org_001",
      data: { slug: "  Acme " },
    });

    expect(result).toMatchObject({ id: "org_001" });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ slug: "acme" }));
  });

  it("throws 404 when the update matches no row", async () => {
    mockDb({ updateRows: [] });

    await expect(
      updateOrganization({ id: "org_ghost", data: { name: "Ghost" } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records an organization.updated audit log with the changed field names only", async () => {
    await updateOrganization({
      id: "org_001",
      data: { name: "New Name", slug: "acme" },
    });

    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "organization.updated",
      targetType: "organization",
      targetId: "org_001",
      metadata: { fields: ["name", "slug"] },
    });
  });

  it("returns 409 when the slug unique constraint fires during the update", async () => {
    mockDb({ updateError: uniqueSlugError() });

    await expect(
      updateOrganization({ id: "org_001", data: { slug: "race" } }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "An organization with this slug already exists",
    });
  });
});
