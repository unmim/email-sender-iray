import { describe, it, expect } from "vitest";
import { sanitizeEmailHtml } from "@/lib/html-sanitize";

describe("sanitizeEmailHtml", () => {
  it("strips script elements including their contents", () => {
    const result = sanitizeEmailHtml("<p>Hello</p><script>alert('xss')</script><p>World</p>");
    expect(result).not.toContain("<script>");
    expect(result).not.toContain("alert(");
    expect(result).toContain("Hello");
    expect(result).toContain("World");
  });

  it("strips iframes, objects, embeds and forms", () => {
    const result = sanitizeEmailHtml(
      '<iframe src="https://evil.test"></iframe><object data="x"></object><embed src="x"><form action="https://evil.test"><input type="text"></form>',
    );
    expect(result).not.toContain("<iframe");
    expect(result).not.toContain("<object");
    expect(result).not.toContain("<embed");
    expect(result).not.toContain("<form");
    expect(result).not.toContain("<input");
  });

  it("strips event-handler attributes while keeping the element", () => {
    const result = sanitizeEmailHtml(
      '<a href="https://acme.dev" onclick="steal()">click</a><img src="https://acme.dev/x.png" onerror="steal()">',
    );
    expect(result).not.toContain("onclick");
    expect(result).not.toContain("onerror");
    expect(result).toContain('href="https://acme.dev"');
    expect(result).toContain('src="https://acme.dev/x.png"');
  });

  it("strips javascript:, data: and vbscript: URLs", () => {
    const result = sanitizeEmailHtml(
      '<a href="javascript:alert(1)">a</a><a href="JaVaScRiPt:alert(1)">b</a><img src="data:text/html,<script>alert(1)</script>"><a href="vbscript:msgbox(1)">c</a>',
    );
    expect(result).not.toContain("javascript:");
    expect(result).not.toContain("JaVaScRiPt:");
    expect(result).not.toContain("data:text/html");
    expect(result).not.toContain("vbscript:");
  });

  it("neutralizes active CSS while preserving other declarations", () => {
    const result = sanitizeEmailHtml(
      '<p style="color: red; width: expression(alert(1)); margin: 0;">text</p>',
    );
    expect(result).not.toContain("expression(");
    expect(result).toContain("color:");
    expect(result).toContain("margin:");
  });

  it("strips style elements but keeps style attributes", () => {
    const result = sanitizeEmailHtml("<style>p { color: red; }</style><p>text</p>");
    expect(result).not.toContain("<style>");
    expect(result).toContain("text");
  });

  it("preserves tables, inline styles, images and links", () => {
    const dirty =
      '<table width="600" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#ffffff" style="color: #333333; font-family: Arial, sans-serif; font-size: 16px; line-height: 24px;">' +
      '<h1 style="margin: 0;">Hello</h1><p>Body with <a href="https://acme.dev" target="_blank">link</a>.</p>' +
      '<img src="https://acme.dev/logo.png" alt="logo" width="120">' +
      "</td></tr></table>";
    const result = sanitizeEmailHtml(dirty);
    expect(result).toContain("<table");
    expect(result).toContain("<td");
    expect(result).toContain("font-family:");
    expect(result).toContain('href="https://acme.dev"');
    expect(result).toContain('rel="noopener"');
    expect(result).toContain('src="https://acme.dev/logo.png"');
  });

  it("keeps mailto, tel and cid links", () => {
    const result = sanitizeEmailHtml(
      '<a href="mailto:a@b.c">m</a><a href="tel:+123">t</a><img src="cid:logo">',
    );
    expect(result).toContain('href="mailto:a@b.c"');
    expect(result).toContain('href="tel:+123"');
    expect(result).toContain('src="cid:logo"');
  });

  it("is idempotent on already-clean email HTML", () => {
    const clean = '<div style="max-width: 600px;"><p style="color: #333;">Hi</p></div>';
    expect(sanitizeEmailHtml(sanitizeEmailHtml(clean))).toBe(sanitizeEmailHtml(clean));
  });
});
