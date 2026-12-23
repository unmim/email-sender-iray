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
  assertAuditLogAccess: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertAuditLogAccess } from "@/lib/plan-limits";
import { PlanLimitError } from "@/domain/errors";
import { mockDb, membershipWithRole, argsFor, type DbMock, type DbMockConfig } from "../_db-mock";
import { getAuditLog, listAuditLogs } from "@/actions/audit-logs/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertAuditLogAccess = vi.mocked(assertAuditLogAccess);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const AUDIT_ROW = {
  id: "log_001",
  organizationId: "org_001",
  actorType: "user",
  actorUserId: "user_1",
  actorApiKeyId: null,
  action: "provider.create",
  targetType: "email_provider",
  targetId: "ep_001",
  metadata: '{"provider":"resend"}',
  ipAddress: "127.0.0.1",
  userAgent: "vitest",
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("getAuditLog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedAssertAuditLogAccess.mockResolvedValue(undefined);
    installDb();
  });

  it("fetches a single audit log by id and parses metadata", async () => {
    installDb({ selectRows: [[AUDIT_ROW]] });

    const result = await getAuditLog({ id: "log_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "log_001",
      action: "provider.create",
      metadata: { provider: "resend" },
    });
  });

  it("throws 404 before any membership check when the audit log is missing", async () => {
    installDb({ selectRows: [[]] });

    await expect(getAuditLog({ id: "log_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("falls back to empty metadata when the stored value is not valid JSON", async () => {
    installDb({ selectRows: [[{ ...AUDIT_ROW, metadata: "{broken" }]] });

    const result = await getAuditLog({ id: "log_001" });

    expect(result).toMatchObject({ metadata: {} });
  });

  it("falls back to empty metadata when the stored value is null", async () => {
    installDb({ selectRows: [[{ ...AUDIT_ROW, metadata: null }]] });

    const result = await getAuditLog({ id: "log_001" });

    expect(result).toMatchObject({ metadata: {} });
  });

  it("returns the org log list when only organizationId is given", async () => {
    const mock = installDb({
      selectRows: [[AUDIT_ROW, { ...AUDIT_ROW, id: "log_002" }]],
    });

    const result = await getAuditLog({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
    expect(argsFor(mock.history, "limit")).toEqual([[100]]);
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getAuditLog({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("propagates membership failures on single fetch", async () => {
    installDb({ selectRows: [[AUDIT_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getAuditLog({ id: "log_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });

  it("propagates membership failures on list fetch", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getAuditLog({ organizationId: "org_forbidden" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });

  it("checks plan access after membership on a single fetch", async () => {
    installDb({ selectRows: [[AUDIT_ROW]] });

    await getAuditLog({ id: "log_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedAssertAuditLogAccess).toHaveBeenCalledWith("org_001");
  });

  it("blocks the single fetch when the plan does not include audit log access", async () => {
    installDb({ selectRows: [[AUDIT_ROW]] });
    mockedAssertAuditLogAccess.mockRejectedValue(
      new PlanLimitError(
        "Your plan does not include audit log access. Upgrade to Pro.",
        "auditLogAccess",
      ),
    );

    await expect(getAuditLog({ id: "log_001" })).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "auditLogAccess",
    });
  });

  it("blocks the org log list when the plan does not include audit log access", async () => {
    mockedAssertAuditLogAccess.mockRejectedValue(
      new PlanLimitError(
        "Your plan does not include audit log access. Upgrade to Pro.",
        "auditLogAccess",
      ),
    );

    await expect(getAuditLog({ organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "auditLogAccess",
    });
  });
});

describe("listAuditLogs", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockedAssertAuditLogAccess.mockResolvedValue(undefined);
    installDb();
  });

  it("applies filters and passes limit and offset to the query", async () => {
    const mock = installDb({ selectRows: [[AUDIT_ROW]] });

    const result = await listAuditLogs({
      organizationId: "org_001",
      actorType: "user",
      action: "provider.create",
      targetType: "email_provider",
      limit: 10,
      offset: 20,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(1);
    expect(result).toMatchObject([{ id: "log_001", metadata: { provider: "resend" } }]);
    expect(argsFor(mock.history, "limit")).toEqual([[10]]);
    expect(argsFor(mock.history, "offset")).toEqual([[20]]);
    expect(argsFor(mock.history, "where")).toHaveLength(1);
  });

  it("defaults to limit 50 and offset 0", async () => {
    const mock = installDb({ selectRows: [[]] });

    const result = await listAuditLogs({ organizationId: "org_001" });

    expect(result).toEqual([]);
    expect(argsFor(mock.history, "limit")).toEqual([[50]]);
    expect(argsFor(mock.history, "offset")).toEqual([[0]]);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(listAuditLogs({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(listAuditLogs({ organizationId: "org_001" })).rejects.toThrow("no access");
  });

  it("blocks the filtered list when the plan does not include audit log access", async () => {
    mockedAssertAuditLogAccess.mockRejectedValue(
      new PlanLimitError(
        "Your plan does not include audit log access. Upgrade to Pro.",
        "auditLogAccess",
      ),
    );

    await expect(listAuditLogs({ organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "auditLogAccess",
    });
    expect(mockedAssertAuditLogAccess).toHaveBeenCalledWith("org_001");
  });
});
