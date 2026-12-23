import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { updateEmailTemplate } from "@/actions/email-templates/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function adminMembership(): Membership {
  return { role: "owner", userId: "user_1" } as unknown as Membership;
}

const ROW = {
  id: "tpl_001",
  organizationId: "org_001",
  name: "Welcome",
  subject: "Welcome!",
  htmlBody: "<p>Hi</p>{{content}}",
  textBody: null,
  createdAt: "2026-09-29T00:00:00.000Z",
  updatedAt: "2026-09-29T00:00:00.000Z",
};

function mockDb(options: {
  existing?: Record<string, unknown>[];
  conflict?: Record<string, unknown>[];
  updated?: Record<string, unknown>[];
}): { set: ReturnType<typeof vi.fn> } {
  const set = vi.fn().mockReturnThis();
  const limit = vi
    .fn()
    .mockResolvedValueOnce(options.existing ?? [])
    .mockResolvedValue(options.conflict ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    update: vi.fn().mockReturnThis(),
    set,
    returning: vi.fn().mockResolvedValue(options.updated ?? []),
  } as unknown as ReturnType<typeof getDb>);
  return { set };
}

describe("updateEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(adminMembership());
    mockedRecordAudit.mockResolvedValue(undefined);
    mockDb({ existing: [ROW], updated: [{ ...ROW, name: "Welcome v2" }] });
  });

  it("updates fields and refreshes updatedAt with an audit record", async () => {
    const { set } = mockDb({
      existing: [ROW],
      updated: [{ ...ROW, name: "Welcome v2" }],
    });

    const result = await updateEmailTemplate({
      id: "tpl_001",
      organizationId: "org_001",
      name: "Welcome v2",
    });

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Welcome v2", updatedAt: expect.any(String) }),
    );
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.updated", targetId: "tpl_001" }),
    );
    expect(result).toMatchObject({ name: "Welcome v2" });
  });

  it("allows partial updates that keep the existing body", async () => {
    mockDb({ existing: [ROW], updated: [{ ...ROW, subject: "New subject" }] });

    const result = await updateEmailTemplate({
      id: "tpl_001",
      organizationId: "org_001",
      subject: "New subject",
    });

    expect(result).toMatchObject({ subject: "New subject" });
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);

    await expect(
      updateEmailTemplate({ id: "tpl_001", organizationId: "org_001", name: "X" }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects renaming onto an existing template name", async () => {
    mockDb({ existing: [ROW], conflict: [{ id: "tpl_002" }], updated: [] });

    await expect(
      updateEmailTemplate({ id: "tpl_001", organizationId: "org_001", name: "Taken" }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("throws 404 for templates outside the caller's organization", async () => {
    mockDb({ existing: [], updated: [] });

    await expect(
      updateEmailTemplate({ id: "tpl_other", organizationId: "org_001", name: "X" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses to modify the system default template", async () => {
    await expect(
      updateEmailTemplate({
        id: "system-default",
        organizationId: "org_001",
        name: "X",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects bodies that drop the content placeholder", async () => {
    mockDb({ existing: [ROW], updated: [] });

    await expect(
      updateEmailTemplate({
        id: "tpl_001",
        organizationId: "org_001",
        htmlBody: "<p>No slot</p>",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
