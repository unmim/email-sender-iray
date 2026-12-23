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
import {
  getEmailTemplate,
  listEmailTemplates,
  previewEmailTemplate,
} from "@/actions/email-templates/get";
import { SYSTEM_DEFAULT_TEMPLATE_ID } from "@/lib/email-templates";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ROW = {
  id: "tpl_001",
  organizationId: "org_001",
  name: "Welcome",
  subject: "Welcome!",
  htmlBody: "<p>Hi {{name}}</p>{{content}}",
  textBody: "Hi {{name}} {{content}}",
  createdAt: "2026-09-29T00:00:00.000Z",
  updatedAt: "2026-09-29T00:00:00.000Z",
};

function mockFindChain(rows: Record<string, unknown>[], withOffset = false) {
  const limit = withOffset
    ? vi.fn().mockReturnValue({ offset: vi.fn().mockResolvedValue(rows) })
    : vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit,
  } as unknown as ReturnType<typeof getDb>);
}

describe("getEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);
    mockFindChain([ROW]);
  });

  it("returns the system default template without a database read", async () => {
    const result = await getEmailTemplate({ id: SYSTEM_DEFAULT_TEMPLATE_ID });

    expect(result).toMatchObject({
      id: SYSTEM_DEFAULT_TEMPLATE_ID,
      isSystem: true,
      organizationId: null,
    });
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("returns an org template after verifying its organization", async () => {
    const result = await getEmailTemplate({ id: "tpl_001" });

    expect(result).toMatchObject({ id: "tpl_001", isSystem: false });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("throws 404 for unknown ids", async () => {
    mockFindChain([]);

    await expect(getEmailTemplate({ id: "tpl_missing" })).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe("listEmailTemplates", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);
    mockFindChain([ROW]);
  });

  it("returns the system default first, then org templates", async () => {
    mockFindChain([ROW], true);

    const result = await listEmailTemplates({ organizationId: "org_001" });

    expect(result.defaultTemplate).toMatchObject({
      id: SYSTEM_DEFAULT_TEMPLATE_ID,
      isSystem: true,
    });
    expect(result.templates).toHaveLength(1);
    expect(result.templates[0]).toMatchObject({ id: "tpl_001" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });
});

describe("previewEmailTemplate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);
    mockFindChain([ROW]);
  });

  it("renders a saved template with sample variables", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      templateId: "tpl_001",
    });

    expect(result.html).toContain("Jane Doe");
    expect(result.html).not.toContain("{{");
    expect(result.text).toContain("Jane Doe");
  });

  it("renders the system default template", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      templateId: SYSTEM_DEFAULT_TEMPLATE_ID,
    });

    expect(result.html).toContain("preview of your message body");
  });

  it("renders draft HTML and sanitizes it like a save would", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      htmlBody: "<p>{{content}}</p><script>alert(1)</script>",
    });

    expect(result.html).not.toContain("<script>");
    expect(result.html).toContain("preview of your message body");
  });

  it("previews a plain-text-only body instead of the placeholder", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      templateId: SYSTEM_DEFAULT_TEMPLATE_ID,
      contentText: "Hello Ada,\n\nYour delivery is scheduled for Friday.",
    });

    expect(result.html).toContain("Hello Ada,");
    expect(result.html).toContain("Your delivery is scheduled for Friday.");
    expect(result.html).not.toContain("preview of your message body");
    expect(result.text).toContain("Hello Ada,");
  });

  it("previews the HTML body when both body parts are present", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      templateId: SYSTEM_DEFAULT_TEMPLATE_ID,
      contentHtml: "<p>HTML version</p>",
      contentText: "Text version",
    });

    expect(result.html).toContain("HTML version");
    expect(result.html).not.toContain("Text version");
    expect(result.text).toContain("Text version");
  });

  it("mirrors an HTML-only body into the plain-text preview", async () => {
    const result = await previewEmailTemplate({
      organizationId: "org_001",
      templateId: SYSTEM_DEFAULT_TEMPLATE_ID,
      contentHtml: "<p>Hello</p><p>Your delivery is scheduled for Friday.</p>",
    });

    expect(result.text).toContain("Hello");
    expect(result.text).toContain("Your delivery is scheduled for Friday.");
    expect(result.text).not.toContain("<p>");
  });

  it("throws 404 for templates outside the caller's organization", async () => {
    mockFindChain([]);

    await expect(
      previewEmailTemplate({ organizationId: "org_001", templateId: "tpl_other" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
