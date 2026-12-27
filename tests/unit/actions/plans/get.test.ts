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
import { getAuthenticatedSession } from "@/lib/services/auth";
import { mockDb, argsFor, type DbMock, type DbMockConfig } from "../_db-mock";
import { getPlan, listPlans } from "@/actions/plans/get";

type Session = Awaited<ReturnType<typeof getAuthenticatedSession>>;

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

function sessionFixture(): Session {
  return {
    user: { id: "user_1", email: "u@test.com", name: "U", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Session;
}

const PLAN_ROW = {
  id: "plan_001",
  slug: "starter",
  name: "Starter",
  priceMicros: "15000000",
  includedVolume: 50000,
  overagePricePerEmailMicros: "0",
  features: '{"maxTeamMembers":5,"maxConnectedProviders":3}',
  isActive: true,
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("getPlan", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionFixture());
    installDb();
  });

  it("fetches a plan by id and parses features", async () => {
    installDb({ selectRows: [[PLAN_ROW]] });

    const result = await getPlan({ id: "plan_001" });

    expect(result).toMatchObject({
      id: "plan_001",
      slug: "starter",
      features: { maxTeamMembers: 5, maxConnectedProviders: 3 },
    });
    expect(mockedGetSession).not.toHaveBeenCalled();
  });

  it("fetches a plan by slug and parses features", async () => {
    installDb({ selectRows: [[PLAN_ROW]] });

    const result = await getPlan({ slug: "starter" });

    expect(result).toMatchObject({
      slug: "starter",
      features: { maxTeamMembers: 5, maxConnectedProviders: 3 },
    });
  });

  it("prefers id over slug when both are provided", async () => {
    const mock = installDb({ selectRows: [[PLAN_ROW]] });

    await getPlan({ id: "plan_001", slug: "ignored" });

    expect(argsFor(mock.history, "where")).toHaveLength(1);
  });

  it("throws 404 when the plan id does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(getPlan({ id: "plan_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 404 when the plan slug does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(getPlan({ slug: "ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 400 when neither id nor slug is provided", async () => {
    await expect(getPlan({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("falls back to empty features for invalid JSON", async () => {
    installDb({ selectRows: [[{ ...PLAN_ROW, features: "{broken" }]] });

    const result = await getPlan({ id: "plan_001" });

    expect(result).toMatchObject({ features: {} });
  });
});

describe("listPlans", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionFixture());
    installDb();
  });

  it("requires a session and returns active plans with parsed features", async () => {
    installDb({ selectRows: [[PLAN_ROW, { ...PLAN_ROW, id: "plan_002", slug: "pro" }]] });

    const result = await listPlans();

    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(result[0]?.features).toEqual({
      maxTeamMembers: 5,
      maxConnectedProviders: 3,
    });
  });

  it("propagates authentication failures", async () => {
    mockedGetSession.mockRejectedValue(new Error("Not authenticated"));

    await expect(listPlans()).rejects.toThrow("Not authenticated");
  });
});
