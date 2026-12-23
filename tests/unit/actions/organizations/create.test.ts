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
import { getAuthenticatedSession } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { createOrganization } from "@/actions/organizations/create";

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedRecordAudit = vi.mocked(recordAudit);

type Session = Awaited<ReturnType<typeof getAuthenticatedSession>>;

function sessionWith(userId = "user_1"): Session {
  return {
    user: { id: userId, email: "user@test.com", name: "User", role: "user" },
    session: { id: "sess_1" },
  } as unknown as Session;
}

function mockBatch(): ReturnType<typeof vi.fn> {
  const batch = vi.fn().mockResolvedValue([]);
  const values = vi.fn((row: Record<string, unknown>) => ({ row }));
  mockedGetDb.mockReturnValue({
    insert: vi.fn().mockReturnValue({ values }),
    batch,
  } as unknown as ReturnType<typeof getDb>);
  return batch;
}

function uniqueSlugError(): Error {
  const d1 = new Error("D1_ERROR: UNIQUE constraint failed: organizations.slug");
  return new Error("Failed query: insert", { cause: d1 });
}

describe("createOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionWith());
    mockBatch();
  });

  it("creates the organization and owner membership in a single batch", async () => {
    const batch = mockBatch();

    const result = await createOrganization({ name: "  Acme Inc ", slug: "  Acme-Slug " });

    expect(result.name).toBe("Acme Inc");
    expect(result.slug).toBe("acme-slug");
    expect(result.id).toEqual(expect.any(String));
    expect(result.createdAt).toEqual(expect.any(String));
    expect(result.updatedAt).toBe(result.createdAt);
    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledTimes(1);

    const statements = batch.mock.calls[0]?.[0] as Array<{ row: Record<string, unknown> }>;
    expect(statements).toHaveLength(2);
    expect(statements[0]?.row).toMatchObject({ name: "Acme Inc", slug: "acme-slug" });
    expect(statements[1]?.row).toMatchObject({ role: "owner", userId: "user_1" });
  });

  it("rejects a missing or blank name with 400", async () => {
    await expect(createOrganization({ name: "", slug: "acme" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createOrganization({ name: "   ", slug: "acme" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedGetSession).not.toHaveBeenCalled();
  });

  it("rejects a missing or blank slug with 400", async () => {
    await expect(createOrganization({ name: "Acme", slug: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createOrganization({ name: "Acme", slug: "  " })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("returns 409 when the slug already exists", async () => {
    const batch = mockBatch();
    batch.mockRejectedValue(uniqueSlugError());

    await expect(createOrganization({ name: "Acme", slug: "acme" })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "An organization with this slug already exists",
    });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records an organization.created audit log after the batch succeeds", async () => {
    const result = await createOrganization({ name: "Acme Inc", slug: "Acme-Slug" });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: result.id,
      actorUserId: "user_1",
      action: "organization.created",
      targetType: "organization",
      targetId: result.id,
      metadata: { name: "Acme Inc", slug: "acme-slug" },
    });
  });

  it("propagates unrelated database errors untouched", async () => {
    const batch = mockBatch();
    const failure = new Error("D1_ERROR: database is locked");
    batch.mockRejectedValue(failure);

    await expect(createOrganization({ name: "Acme", slug: "acme" })).rejects.toBe(failure);
  });
});
