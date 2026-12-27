import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { verifyOrganizationMembership } from "@/lib/services/auth";
import { verifyOrgMembershipOrNotFound } from "@/actions/_lib/membership";
import { AuthenticationError, AuthorizationError } from "@/domain/errors";

const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

describe("verifyOrgMembershipOrNotFound", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the membership when the caller belongs to the organization", async () => {
    const membership = { organizationId: "org_001", role: "owner" } as Membership;
    mockedVerifyMembership.mockResolvedValue(membership);

    const result = await verifyOrgMembershipOrNotFound("org_001", "Email provider");

    expect(result).toBe(membership);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("returns 404 instead of 403 when the caller is outside the organization", async () => {
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(
      verifyOrgMembershipOrNotFound("org_foreign", "Email provider"),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: expect.stringContaining("Email provider not found"),
    });
  });

  it("still returns 401 for unauthenticated callers", async () => {
    mockedVerifyMembership.mockRejectedValue(new AuthenticationError());

    await expect(verifyOrgMembershipOrNotFound("org_001", "Email provider")).rejects.toMatchObject({
      statusCode: 401,
      code: "AUTH_ERROR",
    });
  });

  it("rethrows unexpected errors unchanged", async () => {
    const failure = new Error("D1_ERROR: database is locked");
    mockedVerifyMembership.mockRejectedValue(failure);

    await expect(verifyOrgMembershipOrNotFound("org_001", "Email provider")).rejects.toBe(failure);
  });
});
