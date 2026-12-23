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
import { createEmailTemplate } from "@/actions/email-templates/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function adminMembership(): Membership {
  return { role: "owner", userId: "user_1" } as unknown as Membership;
}

function memberMembership(): Membership {
  return { role: "member", userId: "user_2" } as unknown as Membership;
}

const INSERTED_ROW = {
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
  inserted?: Record<string, unknown>[];
}): { values: ReturnType<typeof vi.fn> } {
  const values = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(options.existing ?? []),
    insert: vi.fn().mockReturnThis(),
    values,
    returning: vi.fn().mockResolvedValue(options.inserted ?? []),
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

const BASE_INPUT = {
  organizationId: "org_001",
  name: "Welcome",
  subject: "Welcome!",
  htmlBody: "<p>Hi</p>{{content}}",
};

describe("createEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(adminMembership());
    mockedRecordAudit.mockResolvedValue(undefined);
    mockDb({ existing: [], inserted: [INSERTED_ROW] });
  });

  it("sanitizes HTML and stores the template with an audit record", async () => {
    const { values } = mockDb({ existing: [], inserted: [INSERTED_ROW] });

    const result = await createEmailTemplate({
      ...BASE_INPUT,
      htmlBody: "<p>Hi</p>{{content}}<script>alert(1)</script>",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        name: "Welcome",
        htmlBody: "<p>Hi</p>{{content}}",
      }),
    );
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.created", targetId: "tpl_001" }),
    );
    expect(result).toMatchObject({ id: "tpl_001", isSystem: false });
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(memberMembership());

    await expect(createEmailTemplate(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("rejects duplicate names with 409", async () => {
    mockDb({ existing: [{ id: "tpl_000" }], inserted: [] });

    await expect(createEmailTemplate(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("rejects HTML without a content placeholder", async () => {
    await expect(
      createEmailTemplate({ ...BASE_INPUT, htmlBody: "<p>No slot</p>" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects unknown template variables", async () => {
    await expect(
      createEmailTemplate({ ...BASE_INPUT, htmlBody: "<p>{{tracking_id}}</p>{{content}}" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects a missing name", async () => {
    await expect(createEmailTemplate({ ...BASE_INPUT, name: "  " })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
