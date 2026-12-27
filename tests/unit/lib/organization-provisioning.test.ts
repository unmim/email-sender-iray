import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import {
  organizationSlugFromUser,
  provisionPersonalOrganization,
} from "@/lib/organization-provisioning";

const mockedGetDb = vi.mocked(getDb);

interface DbMock {
  db: unknown;
  batch: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
}

function createDbMock({
  existing = [] as { organizationId: string }[],
  selectError = undefined as Error | undefined,
} = {}): DbMock {
  const limit = vi.fn(() => {
    if (selectError) return Promise.reject(selectError);
    return Promise.resolve(existing);
  });
  const where = vi.fn().mockReturnValue({ limit });
  const select = vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where }) });
  const values = vi.fn().mockReturnValue({ __insert: true });
  const insert = vi.fn().mockReturnValue({ values });
  const batch = vi.fn().mockResolvedValue([]);

  const db = { select, insert, batch };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);

  return { db, batch, values, limit };
}

const USER = { id: "user_1", name: "Ada Lovelace", email: "ada@esiray.test" };

describe("organizationSlugFromUser", () => {
  it("slugifies the display name", () => {
    expect(organizationSlugFromUser(USER)).toBe("ada-lovelace");
  });

  it("strips accents instead of dropping the characters", () => {
    expect(organizationSlugFromUser({ id: "user_1", name: "José Müller" })).toBe("jose-muller");
  });

  it("falls back to the email local part when the name is empty", () => {
    expect(organizationSlugFromUser({ id: "user_1", name: "   ", email: "ada@esiray.test" })).toBe(
      "ada",
    );
  });

  it("falls back to a generic slug when nothing usable is provided", () => {
    expect(organizationSlugFromUser({ id: "user_1", name: "!!!", email: "" })).toBe("workspace");
  });

  it("caps the slug length", () => {
    const slug = organizationSlugFromUser({ id: "user_1", name: "a".repeat(120) });

    expect(slug).toHaveLength(48);
  });
});

describe("provisionPersonalOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("creates the organization and owner membership in one batch", async () => {
    const { batch, values } = createDbMock();

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBeTypeOf("string");
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0]?.[0]).toHaveLength(2);
    expect(values).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: orgId,
        name: "Ada Lovelace",
        slug: "ada-lovelace",
      }),
    );
    expect(values).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        organizationId: orgId,
        userId: "user_1",
        role: "owner",
      }),
    );
  });

  it("does nothing when the user already belongs to an organization", async () => {
    const { batch, values } = createDbMock({ existing: [{ organizationId: "org_existing" }] });

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBe("org_existing");
    expect(batch).not.toHaveBeenCalled();
    expect(values).not.toHaveBeenCalled();
  });

  it("retries with a unique suffix when the slug is already taken", async () => {
    const { batch, values } = createDbMock();
    batch
      .mockRejectedValueOnce(new Error("UNIQUE constraint failed: organizations.slug"))
      .mockResolvedValueOnce([]);

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBeTypeOf("string");
    expect(batch).toHaveBeenCalledTimes(2);
    const retriedSlug = (values.mock.calls[2]?.[0] as { slug: string }).slug;
    expect(retriedSlug).toMatch(/^ada-lovelace-[0-9a-f]{6}$/);
  });

  it("keeps the suffix within the slug length limit", async () => {
    const { batch, values } = createDbMock();
    batch
      .mockRejectedValueOnce(new Error("UNIQUE constraint failed: organizations.slug"))
      .mockResolvedValueOnce([]);

    await provisionPersonalOrganization({ id: "user_1", name: "a".repeat(120) });

    const retriedSlug = (values.mock.calls[2]?.[0] as { slug: string }).slug;
    expect(retriedSlug.length).toBeLessThanOrEqual(48);
  });

  it("gives up after repeated slug conflicts without throwing", async () => {
    const { batch } = createDbMock();
    batch.mockRejectedValue(new Error("UNIQUE constraint failed: organizations.slug"));

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBeNull();
    expect(batch).toHaveBeenCalledTimes(3);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("organization slug unavailable after retries"),
    );
  });

  it("returns null instead of throwing when the membership lookup fails", async () => {
    createDbMock({ selectError: new Error("D1 unavailable") });

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBeNull();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("D1 unavailable"));
  });

  it("returns null instead of throwing on an unexpected write failure", async () => {
    const { batch } = createDbMock();
    batch.mockRejectedValue(new Error("FOREIGN KEY constraint failed"));

    const orgId = await provisionPersonalOrganization(USER);

    expect(orgId).toBeNull();
    expect(batch).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("FOREIGN KEY"));
  });

  it("rejects a user without an id without touching the database", async () => {
    const orgId = await provisionPersonalOrganization({ id: "" });

    expect(orgId).toBeNull();
    expect(mockedGetDb).not.toHaveBeenCalled();
  });
});
