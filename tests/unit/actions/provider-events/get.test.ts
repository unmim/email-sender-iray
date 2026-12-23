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
import { mockDb, membershipWithRole, argsFor, type DbMock, type DbMockConfig } from "../_db-mock";
import { listProviderEvents } from "@/actions/provider-events/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const MESSAGE_ROW = { organizationId: "org_001" };

const EVENT_ROWS = [
  {
    id: "evt_001",
    emailMessageId: "msg_001",
    sendAttemptId: "sa_001",
    eventType: "bounced",
    rawPayload: null,
    occurredAt: "2026-09-20T04:00:02.000Z",
    createdAt: "2026-09-20T04:00:02.000Z",
  },
  {
    id: "evt_002",
    emailMessageId: "msg_001",
    sendAttemptId: "sa_001",
    eventType: "delivered",
    rawPayload: null,
    occurredAt: "2026-09-20T04:00:01.000Z",
    createdAt: "2026-09-20T04:00:01.000Z",
  },
];

describe("listProviderEvents", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("returns events for the message after verifying membership", async () => {
    installDb({ selectRows: [[MESSAGE_ROW], EVENT_ROWS] });

    const result = await listProviderEvents({ emailMessageId: "msg_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
    expect(result[0]?.eventType).toBe("bounced");
    expect(result[1]?.eventType).toBe("delivered");
  });

  it("applies custom limit and offset", async () => {
    const mock = installDb({
      selectRows: [[MESSAGE_ROW], [EVENT_ROWS[0] ?? {}]],
    });

    await listProviderEvents({
      emailMessageId: "msg_001",
      limit: 5,
      offset: 10,
    });

    expect(argsFor(mock.history, "limit")).toEqual([[1], [5]]);
    expect(argsFor(mock.history, "offset")).toEqual([[10]]);
  });

  it("defaults to limit 50 and offset 0", async () => {
    const mock = installDb({ selectRows: [[MESSAGE_ROW], []] });

    const result = await listProviderEvents({ emailMessageId: "msg_001" });

    expect(result).toEqual([]);
    expect(argsFor(mock.history, "limit")).toEqual([[1], [50]]);
    expect(argsFor(mock.history, "offset")).toEqual([[0]]);
  });

  it("throws 400 when emailMessageId is missing", async () => {
    await expect(listProviderEvents({ emailMessageId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the message does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(listProviderEvents({ emailMessageId: "msg_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures", async () => {
    installDb({ selectRows: [[MESSAGE_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(listProviderEvents({ emailMessageId: "msg_001" })).rejects.toThrow("no access");
  });
});
