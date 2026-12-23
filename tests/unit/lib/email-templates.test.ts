import { describe, it, expect } from "vitest";
import {
  SYSTEM_DEFAULT_TEMPLATE_ID,
  SUPPORTED_TEMPLATE_VARIABLES,
  getSystemDefaultTemplate,
  extractTemplateVariables,
  findUnknownVariables,
  htmlToPlainText,
  plainTextToHtml,
  renderTemplateHtml,
  renderTemplateText,
} from "@/lib/email-templates";

const VARS = {
  content: "<p>Hello</p>",
  name: "Ada",
  email: "sender@acme.dev",
  company: "Acme Corp",
};

describe("system default template", () => {
  it("is always available with a stable identifier and wraps content", () => {
    const template = getSystemDefaultTemplate();
    expect(template.id).toBe(SYSTEM_DEFAULT_TEMPLATE_ID);
    expect(template.isSystem).toBe(true);
    expect(template.organizationId).toBeNull();
    expect(template.htmlBody).toContain("{{content}}");
    expect(template.textBody).toContain("{{content}}");
  });

  it("renders content and company into the default shell", () => {
    const template = getSystemDefaultTemplate();
    const html = renderTemplateHtml(template.htmlBody, VARS);
    expect(html).toContain("<p>Hello</p>");
    expect(html).toContain("Acme Corp");
    expect(html).not.toContain("{{");
  });
});

describe("extractTemplateVariables", () => {
  it("finds each variable once and tolerates whitespace", () => {
    expect(extractTemplateVariables("Hi {{ name }}, {{content}} and {{name}}")).toEqual([
      "name",
      "content",
    ]);
  });

  it("returns an empty list when no variables are present", () => {
    expect(extractTemplateVariables("<p>plain</p>")).toEqual([]);
  });
});

describe("findUnknownVariables", () => {
  it("flags names outside the supported set", () => {
    expect(findUnknownVariables("{{content}} {{tracking_id}} {{foo}}")).toEqual([
      "tracking_id",
      "foo",
    ]);
  });

  it("accepts every supported variable", () => {
    for (const name of SUPPORTED_TEMPLATE_VARIABLES) {
      expect(findUnknownVariables(`{{${name}}}`)).toEqual([]);
    }
  });
});

describe("renderTemplateHtml", () => {
  it("replaces all supported variables", () => {
    const result = renderTemplateHtml(
      "<p>{{content}}</p><p>{{name}} at {{company}} ({{email}})</p>",
      VARS,
    );
    expect(result).toBe("<p><p>Hello</p></p><p>Ada at Acme Corp (sender@acme.dev)</p>");
  });

  it("escapes values but keeps content HTML intact", () => {
    const result = renderTemplateHtml("<p>{{name}} {{company}}</p>", {
      ...VARS,
      name: '<img src=x onerror="steal()">',
      company: "A & B",
    });
    expect(result).not.toContain("<img");
    expect(result).toContain("&lt;img");
    expect(result).toContain("A &amp; B");
  });

  it("throws on unknown variables instead of leaking them", () => {
    expect(() => renderTemplateHtml("<p>{{tracking_id}}</p>", VARS)).toThrow(
      "Unknown template variable: tracking_id",
    );
  });
});

describe("renderTemplateText", () => {
  it("replaces variables without HTML escaping", () => {
    const result = renderTemplateText("Hi {{name}} at {{company}}", {
      ...VARS,
      name: "A & B",
    });
    expect(result).toBe("Hi A & B at Acme Corp");
  });

  it("throws on unknown variables", () => {
    expect(() => renderTemplateText("{{foo}}", VARS)).toThrow("Unknown template variable: foo");
  });
});

describe("plainTextToHtml", () => {
  it("escapes every markup character so plain text cannot inject HTML", () => {
    const html = plainTextToHtml("<b>bold</b> & 'quoted' \"double\"");

    expect(html).not.toMatch(/[<>"']/);
    expect(html).toContain("bold");
    expect(html).toContain("&");
  });

  it("turns line breaks into line-break elements", () => {
    expect(plainTextToHtml("first\nsecond")).toContain("<br>");
    expect(plainTextToHtml("first\r\nsecond")).toContain("<br>");
  });

  it("normalizes Windows line endings without leaving a stray carriage return", () => {
    const html = plainTextToHtml("first\r\nsecond");

    expect(html).not.toContain("\r");
    expect(html).toContain("first");
    expect(html).toContain("second");
  });

  it("leaves plain text without markup unchanged apart from the line breaks", () => {
    expect(plainTextToHtml("Hello Ada")).toBe("Hello Ada");
  });
});

const AMP = String.fromCharCode(38);

describe("htmlToPlainText", () => {
  it("removes markup and keeps the readable text", () => {
    expect(htmlToPlainText("<p>Hello <strong>world</strong></p>")).toBe("Hello world");
  });

  it("turns line breaks into newlines", () => {
    expect(htmlToPlainText("Line1<br>Line2")).toBe("Line1\nLine2");
    expect(htmlToPlainText("Line1<br />Line2")).toBe("Line1\nLine2");
  });

  it("separates paragraphs with a blank line", () => {
    expect(htmlToPlainText("<p>one</p><p>two</p>")).toBe("one\n\ntwo");
  });

  it("keeps list items on their own lines", () => {
    expect(htmlToPlainText("<ul><li>One</li><li>Two</li></ul>")).toBe("One\n\nTwo");
  });

  it("decodes HTML entities", () => {
    const html = `<p>5 ${AMP}lt; 6 ${AMP}amp; 7 ${AMP}gt; 2 ${AMP}#8212; ok</p>`;

    expect(htmlToPlainText(html)).toBe("5 < 6 & 7 > 2 — ok");
  });

  it("keeps the URL of a link next to its label", () => {
    expect(htmlToPlainText('<p>See <a href="https://esiray.dev">our site</a></p>')).toBe(
      "See our site (https://esiray.dev)",
    );
  });

  it("keeps the alternative text of an image", () => {
    expect(
      htmlToPlainText('<p><img src="https://esiray.dev/logo.png" alt="Esiray logo"></p>'),
    ).toBe("Esiray logo");
  });

  it("drops script and style content", () => {
    const html = "<p>Visible</p><script>alert(1)</script><style>p{color:red}</style>";

    expect(htmlToPlainText(html)).toBe("Visible");
  });

  it("collapses whitespace and never leaves more than one blank line", () => {
    expect(htmlToPlainText("<p>one</p>\n\n\n<p>two</p>")).toBe("one\n\ntwo");
    expect(htmlToPlainText("<p>one   two</p>")).toBe("one two");
  });

  it("returns an empty string for markup without text", () => {
    expect(htmlToPlainText("<div><span></span></div>")).toBe("");
  });

  it("leaves plain text unchanged", () => {
    expect(htmlToPlainText("Hello Ada")).toBe("Hello Ada");
  });
});
