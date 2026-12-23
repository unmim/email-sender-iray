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
import { getSendingDomain } from "@/actions/sending-domains/get";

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

describe("getSendingDomain", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("fetches a single domain by id after verifying its org", async () => {
    installDb({ selectRows: [[DOMAIN_ROW]] });

    const result = await getSendingDomain({ id: "sd_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(DOMAIN_ROW);
  });

  it("throws 404 before membership checks when the domain is missing", async () => {
    installDb({ selectRows: [[]] });

    await expect(getSendingDomain({ id: "sd_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getSendingDomain({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("lists all domains for the organization", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW, { ...DOMAIN_ROW, id: "sd_002", domain: "other.com" }]],
    });

    const result = await getSendingDomain({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
    expect(result).toMatchObject([{ id: "sd_001" }, { id: "sd_002" }]);
  });

  it("returns an empty list when the org has no domains", async () => {
    installDb({ selectRows: [[]] });

    const result = await getSendingDomain({ organizationId: "org_001" });

    expect(result).toEqual([]);
  });

  it("propagates membership failures on single fetch", async () => {
    installDb({ selectRows: [[DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getSendingDomain({ id: "sd_001" })).rejects.toThrow("no access");
  });

  it("propagates membership failures on list fetch", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getSendingDomain({ organizationId: "org_forbidden" })).rejects.toThrow(
      "no access",
    );
  });
});
