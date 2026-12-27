const AMP = "&";
const AMP_ENTITY = `${AMP}amp;`;
const LT_ENTITY = `${AMP}lt;`;
const GT_ENTITY = `${AMP}gt;`;
const QUOT_ENTITY = `${AMP}quot;`;

const HTML_ESCAPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&/g, AMP_ENTITY],
  [/</g, LT_ENTITY],
  [/>/g, GT_ENTITY],
  [/"/g, QUOT_ENTITY],
];

export function escapeHtml(value: string): string {
  return HTML_ESCAPES.reduce(
    (escaped, [pattern, replacement]) => escaped.replace(pattern, replacement),
    value,
  );
}

export function wrapActionEmailHtml(url: string, intro: string, action: string): string {
  const href = escapeHtml(url);
  return [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5">',
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${href}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#4f46e5;color:#ffffff;text-decoration:none">${escapeHtml(action)}</a></p>`,
    `<p style="color:#6b7280;font-size:13px">If the button does not work, copy this address into your browser:<br>${href}</p>`,
    '<p style="color:#6b7280;font-size:13px">If you were not expecting this email, you can ignore it.</p>',
    "</div>",
  ].join("");
}
