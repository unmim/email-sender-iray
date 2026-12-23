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
import { deleteEmailTemplate, duplicateEmailTemplate } from "@/actions/email-templates/delete";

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

function mockDeleteDb(deleted: Record<string, unknown>[]) {
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    returning: vi.fn().mockResolvedValue(deleted),
  } as unknown as ReturnType<typeof getDb>);
}

describe("deleteEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(adminMembership());
    mockedRecordAudit.mockResolvedValue(undefined);
    mockDeleteDb([ROW]);
  });

  it("hard-deletes the org template and audits the deletion", async () => {
    const result = await deleteEmailTemplate({ id: "tpl_001", organizationId: "org_001" });

    expect(result).toMatchObject({ id: "tpl_001" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.deleted", targetId: "tpl_001" }),
    );
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);

    await expect(
      deleteEmailTemplate({ id: "tpl_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("throws 404 for templates outside the caller's organization", async () => {
    mockDeleteDb([]);

    await expect(
      deleteEmailTemplate({ id: "tpl_other", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses to delete the system default template", async () => {
    await expect(
      deleteEmailTemplate({ id: "system-default", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("duplicateEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(adminMembership());
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("copies an org template under a suffixed name", async () => {
    const limit = vi.fn().mockResolvedValueOnce([ROW]).mockResolvedValue([]);
    const values = vi.fn().mockReturnThis();
    mockedGetDb.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit,
      insert: vi.fn().mockReturnThis(),
      values,
      returning: vi.fn().mockResolvedValue([{ ...ROW, id: "tpl_002", name: "Welcome (copy)" }]),
    } as unknown as ReturnType<typeof getDb>);

    const result = await duplicateEmailTemplate({ id: "tpl_001", organizationId: "org_001" });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org_001", name: "Welcome (copy)" }),
    );
    expect(result).toMatchObject({ id: "tpl_002", name: "Welcome (copy)" });
  });

  it("duplicates the system default template into an owned copy", async () => {
    const limit = vi.fn().mockResolvedValue([]);
    const values = vi.fn().mockReturnThis();
    mockedGetDb.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit,
      insert: vi.fn().mockReturnThis(),
      values,
      returning: vi
        .fn()
        .mockResolvedValue([{ ...ROW, id: "tpl_003", name: "Default ESIray Template (copy)" }]),
    } as unknown as ReturnType<typeof getDb>);

    const result = await duplicateEmailTemplate({
      id: "system-default",
      organizationId: "org_001",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Default ESIray Template (copy)" }),
    );
    expect(result).toMatchObject({ id: "tpl_003" });
  });

  it("throws 404 for missing source templates", async () => {
    mockedGetDb.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof getDb>);

    await expect(
      duplicateEmailTemplate({ id: "tpl_missing", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
