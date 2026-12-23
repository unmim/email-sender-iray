import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  assertSendingDomainCap: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertSendingDomainCap } from "@/lib/plan-limits";
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { createSendingDomain } from "@/actions/sending-domains/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertCap = vi.mocked(assertSendingDomainCap);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const CREATED_ROW = {
  id: "sd_001",
  organizationId: "org_001",
  domain: "example.com",
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("createSendingDomain", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedAssertCap.mockResolvedValue(undefined);
    installDb();
  });

  it("creates the domain with a trimmed lowercase value", async () => {
    const mock = installDb({
      selectRows: [[]],
      insertRows: [CREATED_ROW],
    });

    const result = await createSendingDomain({
      organizationId: "org_001",
      domain: "  Example.COM ",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mock.values).toHaveBeenCalledWith({
      organizationId: "org_001",
      domain: "example.com",
    });
    expect(result).toEqual(CREATED_ROW);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(
      createSendingDomain({ organizationId: "", domain: "example.com" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when domain is missing", async () => {
    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "example.com" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("allows admins to create sending domains", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    installDb({ selectRows: [[]], insertRows: [CREATED_ROW] });

    const result = await createSendingDomain({
      organizationId: "org_001",
      domain: "example.com",
    });

    expect(result).toEqual(CREATED_ROW);
  });

  it("throws 409 when the domain is already registered for the org", async () => {
    installDb({ selectRows: [[{ id: "sd_existing" }]] });

    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "example.com" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
  });

  it("propagates the plan-limit error when the domain cap is reached", async () => {
    mockedAssertCap.mockRejectedValue(new Error("Your plan allows up to 1 sending domains."));

    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "example.com" }),
    ).rejects.toThrow("Your plan allows up to 1 sending domains.");
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001");
  });

  it("throws 500 when the insert returns no row", async () => {
    installDb({ selectRows: [[]], insertRows: [] });

    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "example.com" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      createSendingDomain({ organizationId: "org_001", domain: "example.com" }),
    ).rejects.toThrow("no access");
  });
});
