import type { EmailTemplate } from "./db/schema";

export const SYSTEM_DEFAULT_TEMPLATE_ID = "system-default";

export const SUPPORTED_TEMPLATE_VARIABLES = ["content", "name", "email", "company"] as const;

export type TemplateVariableName = (typeof SUPPORTED_TEMPLATE_VARIABLES)[number];

export interface TemplateVariables {
  content: string;
  name: string;
  email: string;
  company: string;
}

export interface SerializedEmailTemplate {
  id: string;
  organizationId: string | null;
  name: string;
  subject: string | null;
  htmlBody: string;
  textBody: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  isSystem: boolean;
}

const VARIABLE_PATTERN = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

const DEFAULT_HTML = [
  '<div style="max-width: 600px; margin: 0 auto; font-family: Arial, sans-serif; color: #333333;">',
  '<div style="padding: 24px;">{{content}}</div>',
  '<div style="padding: 16px 24px; border-top: 1px solid #eeeeee; color: #999999; font-size: 12px;">',
  '<p style="margin: 0;">Sent by {{company}} via ESIray.</p>',
  "</div>",
  "</div>",
].join("");

const DEFAULT_TEXT = "{{content}}\n\n--\nSent by {{company}} via ESIray.";

export function getSystemDefaultTemplate(): SerializedEmailTemplate {
  return {
    id: SYSTEM_DEFAULT_TEMPLATE_ID,
    organizationId: null,
    name: "Default ESIray Template",
    subject: null,
    htmlBody: DEFAULT_HTML,
    textBody: DEFAULT_TEXT,
    createdAt: null,
    updatedAt: null,
    isSystem: true,
  };
}

export function serializeEmailTemplate(row: EmailTemplate): SerializedEmailTemplate {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    subject: row.subject,
    htmlBody: row.htmlBody,
    textBody: row.textBody,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    isSystem: false,
  };
}

export function extractTemplateVariables(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(VARIABLE_PATTERN)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found];
}

export function findUnknownVariables(template: string): string[] {
  const supported = new Set<string>(SUPPORTED_TEMPLATE_VARIABLES);
  return extractTemplateVariables(template).filter((name) => !supported.has(name));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function replaceVariables(template: string, vars: TemplateVariables, escape: boolean): string {
  const unknown = findUnknownVariables(template);
  if (unknown.length > 0) {
    throw new Error(`Unknown template variable: ${unknown.join(", ")}`);
  }
  const values: Record<TemplateVariableName, string> = {
    content: vars.content,
    name: escape ? escapeHtml(vars.name) : vars.name,
    email: escape ? escapeHtml(vars.email) : vars.email,
    company: escape ? escapeHtml(vars.company) : vars.company,
  };
  return template.replace(VARIABLE_PATTERN, (_, name: string) => {
    return values[name as TemplateVariableName] ?? "";
  });
}

export function renderTemplateHtml(templateHtml: string, vars: TemplateVariables): string {
  return replaceVariables(templateHtml, vars, true);
}

export function renderTemplateText(templateText: string, vars: TemplateVariables): string {
  return replaceVariables(templateText, vars, false);
}

/**
 * Converts a plain-text body into safe HTML: every markup character is
 * escaped and line breaks become `<br>`.
 *
 * Used when a message has a plain-text body but no HTML body, so the HTML
 * part carries the content instead of an empty template shell.
 */
export function plainTextToHtml(text: string): string {
  return escapeHtml(text).replace(/\r\n/g, "\n").replace(/\n/g, "<br>\n");
}

const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const SCRIPT_STYLE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;
const LINK_TAG = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const IMAGE_TAG = /<img\b[^>]*>/gi;
const ANY_TAG = /<[^>]*>/g;
const HTML_ENTITY = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  deg: "°",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  para: "¶",
  times: "×",
  divide: "÷",
};

function decodeHtmlEntities(value: string): string {
  return value.replace(HTML_ENTITY, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const isHex = entity[1] === "x" || entity[1] === "X";
      const digits = isHex ? entity.slice(2) : entity.slice(1);
      const codePoint = Number.parseInt(digits, isHex ? 16 : 10);
      if (!Number.isInteger(codePoint) || codePoint < 0x20 || codePoint > 0x10ffff) {
        return match;
      }
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) return match;
      return String.fromCodePoint(codePoint);
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function extractAttribute(attributes: string, name: string): string {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = pattern.exec(attributes);
  return match?.[1] ?? match?.[2] ?? "";
}

/**
 * Converts an HTML body into its plain-text representation.
 *
 * Used when a message has an HTML body but no plain-text body. The parts of
 * a `multipart/alternative` message are interchangeable representations of
 * the same content (RFC 2046 §5.1.4), so the `text/plain` part has to carry
 * the body as well — otherwise a recipient whose client prefers plain text
 * receives an email that only contains the template footer.
 *
 * Deliberately small and dependency-free: the jobs Worker renders recurring
 * schedules with this helper and must stay free of DOM-oriented packages.
 * Markup is removed, block-level elements become line breaks, links keep
 * their URL and images keep their alternative text.
 */
export function htmlToPlainText(html: string): string {
  const withoutComments = html.replace(HTML_COMMENT, " ");
  const withoutScripts = withoutComments.replace(SCRIPT_STYLE_BLOCK, " ");
  const withLinks = withoutScripts.replace(
    LINK_TAG,
    (_match, attributes: string, label: string) => {
      const href = extractAttribute(attributes, "href");
      return href ? `${label} (${href})` : label;
    },
  );
  const withImages = withLinks.replace(IMAGE_TAG, (tag) => extractAttribute(tag, "alt"));
  const withBreaks = withImages.replace(BLOCK_TAG, "\n");
  const withoutTags = withBreaks.replace(ANY_TAG, "");
  return decodeHtmlEntities(withoutTags)
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
