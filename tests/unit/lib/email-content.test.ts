import { describe, it, expect, vi } from "vitest";
import { renderEmailContent, resolveEmailTemplate } from "@/lib/email-content";
import { SYSTEM_DEFAULT_TEMPLATE_ID, getSystemDefaultTemplate } from "@/lib/email-templates";

type Db = Parameters<typeof resolveEmailTemplate>[0];

const VARS = {
  name: "Ada",
  email: "sender@acme.dev",
  company: "Acme Corp",
};

const TEMPLATE_ROW = {
  id: "tpl_001",
  organizationId: "org_001",
  name: "Welcome",
  subject: "Welcome!",
  htmlBody: '<div class="shell">{{content}}</div>',
  textBody: "{{content}}",
  createdAt: "2026-09-29T00:00:00.000Z",
  updatedAt: "2026-09-29T00:00:00.000Z",
};

function fakeDb(rows: Record<string, unknown>[]): Db {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  return { select } as unknown as Db;
}

describe("resolveEmailTemplate", () => {
  it("returns the system default template without reading the database", async () => {
    const db = fakeDb([]);

    const result = await resolveEmailTemplate(db, "org_001", SYSTEM_DEFAULT_TEMPLATE_ID);

    expect(result.id).toBe(SYSTEM_DEFAULT_TEMPLATE_ID);
    expect(result.htmlBody).toContain("{{content}}");
    expect(db.select).not.toHaveBeenCalled();
  });

  it("returns the system default template when no template is selected", async () => {
    const result = await resolveEmailTemplate(fakeDb([]), "org_001", undefined);

    expect(result.id).toBe(SYSTEM_DEFAULT_TEMPLATE_ID);
  });

  it("returns the organization template for a custom template id", async () => {
    const result = await resolveEmailTemplate(fakeDb([TEMPLATE_ROW]), "org_001", "tpl_001");

    expect(result).toMatchObject({
      id: "tpl_001",
      htmlBody: '<div class="shell">{{content}}</div>',
      textBody: "{{content}}",
    });
  });

  it("falls back to the system default when the template is not in the organization", async () => {
    const result = await resolveEmailTemplate(fakeDb([]), "org_001", "tpl_other_org");

    expect(result.id).toBe(SYSTEM_DEFAULT_TEMPLATE_ID);
  });
});

describe("renderEmailContent", () => {
  it("renders an HTML body into the template content slot", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      "<p>Hello {{name}}</p>",
      undefined,
      VARS,
    );

    expect(rendered.htmlBody).toContain("<p>Hello Ada</p>");
    expect(rendered.htmlBody).toContain("Acme Corp");
    expect(rendered.htmlBody).not.toContain("{{");
  });

  it("renders a plain-text-only body into the HTML part as well", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      undefined,
      "Hello Ada,\n\nYour delivery is scheduled for Friday.\n\nBest regards,",
      VARS,
    );

    expect(rendered.htmlBody).toContain("Hello Ada,");
    expect(rendered.htmlBody).toContain("Your delivery is scheduled for Friday.");
    expect(rendered.htmlBody).toContain("<br>");
    expect(rendered.textBody).toContain("Hello Ada,");
  });

  it("escapes markup in a plain-text-only body so it cannot inject HTML", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      undefined,
      "Watch out: <script>alert('x')</script> & co",
      VARS,
    );

    expect(rendered.htmlBody).not.toContain("<script>");
    expect(rendered.htmlBody).not.toContain("</" + "script>");
    expect(rendered.htmlBody).toContain("Watch out:");
    expect(rendered.htmlBody).toContain("alert(");
  });

  it("keeps the plain text part when the template has no text body", () => {
    const template = { ...getSystemDefaultTemplate(), textBody: null };

    const rendered = renderEmailContent(template, undefined, "Hello Ada,", VARS);

    expect(rendered.textBody).toBe("Hello Ada,");
    expect(rendered.htmlBody).toContain("Hello Ada,");
  });

  it("leaves the content slot empty when there is no body at all", () => {
    const rendered = renderEmailContent(getSystemDefaultTemplate(), undefined, undefined, VARS);

    expect(rendered.htmlBody).not.toContain("<br>");
    expect(rendered.htmlBody).toContain("Acme Corp");
    expect(rendered.textBody).toContain("Acme Corp");
  });

  it("mirrors an HTML-only body into the plain-text part", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      "<p>Hello Ada</p><p>Your delivery is scheduled for Friday.</p>",
      undefined,
      VARS,
    );

    expect(rendered.textBody).toContain("Hello Ada");
    expect(rendered.textBody).toContain("Your delivery is scheduled for Friday.");
  });

  it("prefers the HTML body when both parts are present", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      "<p>HTML version</p>",
      "Text version",
      VARS,
    );

    expect(rendered.htmlBody).toContain("<p>HTML version</p>");
    expect(rendered.htmlBody).not.toContain("Text version");
    expect(rendered.textBody).toContain("Text version");
  });

  it("substitutes template variables in both parts", () => {
    const rendered = renderEmailContent(
      getSystemDefaultTemplate(),
      "<p>Hi {{name}} from {{company}}</p>",
      "Hi {{name}} from {{company}}",
      VARS,
    );

    expect(rendered.htmlBody).toContain("Hi Ada from Acme Corp");
    expect(rendered.textBody).toContain("Hi Ada from Acme Corp");
  });

  it("rejects an unknown template variable instead of sending it through", () => {
    expect(() =>
      renderEmailContent(getSystemDefaultTemplate(), "<p>{{tracking_id}}</p>", undefined, VARS),
    ).toThrow(/Unknown template variable/);
  });
});
