import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { deleteSendingDomain } from "@/actions/sending-domains/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const DOMAIN_ROW = {
  id: "sd_001",
  organizationId: "org_001",
  domain: "example.com",
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("deleteSendingDomain", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("deletes the domain and returns the row", async () => {
    const mock = installDb({ deleteRows: [DOMAIN_ROW] });

    const result = await deleteSendingDomain({
      id: "sd_001",
      organizationId: "org_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(DOMAIN_ROW);
  });

  it("throws 400 when id is missing", async () => {
    await expect(deleteSendingDomain({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      deleteSendingDomain({ id: "sd_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("allows admins to delete sending domains", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    installDb({ deleteRows: [DOMAIN_ROW] });

    const result = await deleteSendingDomain({
      id: "sd_001",
      organizationId: "org_001",
    });

    expect(result).toEqual(DOMAIN_ROW);
  });

  it("throws 404 when no domain was deleted", async () => {
    installDb({ deleteRows: [] });

    await expect(
      deleteSendingDomain({ id: "sd_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(deleteSendingDomain({ id: "sd_001", organizationId: "org_001" })).rejects.toThrow(
      "no access",
    );
  });

  it("propagates raw database delete errors", async () => {
    const failure = new Error("D1_ERROR: database is locked");
    installDb({ deleteRows: [], deleteError: failure });

    await expect(deleteSendingDomain({ id: "sd_001", organizationId: "org_001" })).rejects.toBe(
      failure,
    );
  });
});
