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
import { getAuthenticatedSession, verifyOrganizationMembership } from "@/lib/services/auth";
import { mockDb, membershipWithRole, argsFor, type DbMock, type DbMockConfig } from "../_db-mock";
import { getPaddleEvent, listPaddleEvents } from "@/actions/paddle-events/get";

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function session(): Awaited<ReturnType<typeof getAuthenticatedSession>> {
  return {
    user: { id: "user_1" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof getAuthenticatedSession>>;
}

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const PADDLE_EVENT_ROW = {
  id: "pe_001",
  paddleEventId: "pte_123",
  eventType: "subscription.updated",
  organizationId: "org_001",
  occurredAt: "2026-09-20T04:00:00.000Z",
  rawPayload: '{"event_type":"subscription.updated"}',
  status: "processed",
  processingError: null,
  receivedAt: "2026-09-20T04:00:01.000Z",
  processedAt: "2026-09-20T04:00:02.000Z",
};

describe("getPaddleEvent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(session());
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("requires an authenticated session before fetching by id", async () => {
    const mock = installDb({ selectRows: [[PADDLE_EVENT_ROW]] });
    mockedGetSession.mockRejectedValue(new Error("unauthenticated"));

    await expect(getPaddleEvent({ id: "pe_001" })).rejects.toThrow("unauthenticated");
    expect(argsFor(mock.history, "select")).toHaveLength(0);
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("fetches a single event and verifies membership of its org", async () => {
    installDb({ selectRows: [[PADDLE_EVENT_ROW]] });

    const result = await getPaddleEvent({ id: "pe_001" });

    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "pe_001",
      paddleEventId: "pte_123",
      status: "processed",
    });
  });

  it("returns 404 for events not bound to an organization (fail closed)", async () => {
    installDb({
      selectRows: [[{ ...PADDLE_EVENT_ROW, organizationId: null }]],
    });

    await expect(getPaddleEvent({ id: "pe_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the event does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(getPaddleEvent({ id: "pe_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns the org event list when only organizationId is given", async () => {
    installDb({ selectRows: [[PADDLE_EVENT_ROW]] });

    const result = await getPaddleEvent({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(1);
    expect(result).toMatchObject([{ id: "pe_001" }]);
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getPaddleEvent({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("propagates membership failures on list fetch", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getPaddleEvent({ organizationId: "org_forbidden" })).rejects.toThrow("no access");
  });
});

describe("listPaddleEvents", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("filters by event type and applies limit and offset", async () => {
    const mock = installDb({ selectRows: [[PADDLE_EVENT_ROW]] });

    const result = await listPaddleEvents({
      organizationId: "org_001",
      eventType: "subscription.updated",
      limit: 5,
      offset: 10,
    });

    expect(result).toHaveLength(1);
    expect(argsFor(mock.history, "limit")).toEqual([[5]]);
    expect(argsFor(mock.history, "offset")).toEqual([[10]]);
    expect(argsFor(mock.history, "where")).toHaveLength(1);
  });

  it("defaults to limit 50 and offset 0", async () => {
    const mock = installDb({ selectRows: [[]] });

    const result = await listPaddleEvents({ organizationId: "org_001" });

    expect(result).toEqual([]);
    expect(argsFor(mock.history, "limit")).toEqual([[50]]);
    expect(argsFor(mock.history, "offset")).toEqual([[0]]);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(listPaddleEvents({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(listPaddleEvents({ organizationId: "org_001" })).rejects.toThrow("no access");
  });
});
