import sanitizeHtml from "sanitize-html";

const EMAIL_TAGS = [
  "a",
  "b",
  "blockquote",
  "br",
  "caption",
  "center",
  "code",
  "col",
  "colgroup",
  "del",
  "div",
  "em",
  "font",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
] as const;

const CSS_VALUE = /^[-\w\s.,%#!()'"/]+$/;

const EMAIL_STYLES: Record<string, RegExp[]> = {
  background: [CSS_VALUE],
  "background-color": [CSS_VALUE],
  border: [CSS_VALUE],
  "border-bottom": [CSS_VALUE],
  "border-collapse": [CSS_VALUE],
  "border-color": [CSS_VALUE],
  "border-left": [CSS_VALUE],
  "border-radius": [CSS_VALUE],
  "border-right": [CSS_VALUE],
  "border-spacing": [CSS_VALUE],
  "border-top": [CSS_VALUE],
  "border-width": [CSS_VALUE],
  color: [CSS_VALUE],
  display: [CSS_VALUE],
  font: [CSS_VALUE],
  "font-family": [CSS_VALUE],
  "font-size": [CSS_VALUE],
  "font-style": [CSS_VALUE],
  "font-weight": [CSS_VALUE],
  height: [CSS_VALUE],
  "letter-spacing": [CSS_VALUE],
  "line-height": [CSS_VALUE],
  "list-style": [CSS_VALUE],
  margin: [CSS_VALUE],
  "margin-bottom": [CSS_VALUE],
  "margin-left": [CSS_VALUE],
  "margin-right": [CSS_VALUE],
  "margin-top": [CSS_VALUE],
  "max-width": [CSS_VALUE],
  "min-width": [CSS_VALUE],
  "mso-line-height-rule": [CSS_VALUE],
  padding: [CSS_VALUE],
  "padding-bottom": [CSS_VALUE],
  "padding-left": [CSS_VALUE],
  "padding-right": [CSS_VALUE],
  "padding-top": [CSS_VALUE],
  "text-align": [CSS_VALUE],
  "text-decoration": [CSS_VALUE],
  "text-transform": [CSS_VALUE],
  "vertical-align": [CSS_VALUE],
  width: [CSS_VALUE],
};

const ACTIVE_CSS_PATTERNS = [
  /expression\s*\(/i,
  /-moz-binding/i,
  /behaviou?r\s*:/i,
  /url\s*\(\s*['"]?\s*javascript:/i,
  /url\s*\(\s*['"]?\s*data:/i,
  /url\s*\(\s*['"]?\s*vbscript:/i,
];

const ACTIVE_CSS_DECLARATION =
  /(?:[^:;{}()]*:\s*)?(?:expression\s*\([^;{}"'>]*\)|-moz-binding[^;{}"'>]*|behaviou?r\s*:[^;{}"'>]*|url\s*\(\s*['"]?\s*(?:javascript|data|vbscript):[^;{}"'>]*\))\s*;?/gi;

export function sanitizeEmailHtml(dirty: string): string {
  const cleaned = sanitizeHtml(dirty, {
    allowedTags: [...EMAIL_TAGS],
    allowedAttributes: {
      a: ["href", "title", "target", "style", "rel"],
      img: ["src", "alt", "title", "width", "height", "style", "align"],
      table: ["width", "cellpadding", "cellspacing", "border", "align", "bgcolor", "style", "role"],
      td: ["colspan", "rowspan", "width", "height", "align", "valign", "bgcolor", "style"],
      th: ["colspan", "rowspan", "width", "height", "align", "valign", "bgcolor", "style"],
      tr: ["align", "valign", "bgcolor", "style"],
      font: ["color", "face", "size"],
      hr: ["width", "align"],
      "*": ["style", "align", "title"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel", "cid"],
    allowedStyles: { "*": EMAIL_STYLES },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, rel: "noopener" },
      }),
    },
  });
  if (ACTIVE_CSS_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return cleaned.replace(ACTIVE_CSS_DECLARATION, "");
  }
  return cleaned;
}
