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
import { getProviderCatalogEntry, listProviderCatalog } from "@/actions/provider-catalog/get";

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

const CATALOG_ROW = {
  id: "pc_001",
  slug: "resend",
  displayName: "Resend",
  iconUrl: null,
  baseCostPerEmailMicros: "0",
  capabilities: '{"html":true,"templates":false}',
  isActive: true,
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("getProviderCatalogEntry", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionFixture());
    installDb();
  });

  it("fetches a catalog entry by id and parses capabilities", async () => {
    installDb({ selectRows: [[CATALOG_ROW]] });

    const result = await getProviderCatalogEntry({ id: "pc_001" });

    expect(result).toMatchObject({
      id: "pc_001",
      slug: "resend",
      capabilities: { html: true, templates: false },
    });
    expect(mockedGetSession).not.toHaveBeenCalled();
  });

  it("fetches a catalog entry by slug and parses capabilities", async () => {
    installDb({ selectRows: [[CATALOG_ROW]] });

    const result = await getProviderCatalogEntry({ slug: "resend" });

    expect(result).toMatchObject({
      slug: "resend",
      capabilities: { html: true, templates: false },
    });
  });

  it("prefers id over slug when both are provided", async () => {
    const mock = installDb({ selectRows: [[CATALOG_ROW]] });

    await getProviderCatalogEntry({ id: "pc_001", slug: "ignored" });

    expect(argsFor(mock.history, "where")).toHaveLength(1);
  });

  it("throws 404 when the id does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(getProviderCatalogEntry({ id: "pc_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 404 when the slug does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(getProviderCatalogEntry({ slug: "ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 400 when neither id nor slug is provided", async () => {
    await expect(getProviderCatalogEntry({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("falls back to empty capabilities for invalid JSON", async () => {
    installDb({
      selectRows: [[{ ...CATALOG_ROW, capabilities: "{broken" }]],
    });

    const result = await getProviderCatalogEntry({ id: "pc_001" });

    expect(result).toMatchObject({ capabilities: {} });
  });
});

describe("listProviderCatalog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionFixture());
    installDb();
  });

  it("requires a session and returns active catalog entries", async () => {
    installDb({
      selectRows: [[CATALOG_ROW, { ...CATALOG_ROW, id: "pc_002", slug: "brevo" }]],
    });

    const result = await listProviderCatalog();

    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(result[0]?.capabilities).toEqual({ html: true, templates: false });
  });

  it("propagates authentication failures", async () => {
    mockedGetSession.mockRejectedValue(new Error("Not authenticated"));

    await expect(listProviderCatalog()).rejects.toThrow("Not authenticated");
  });
});
