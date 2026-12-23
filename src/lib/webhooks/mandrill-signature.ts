import { encodeBase64, timingSafeEqualStrings } from "./bytes";
import { parseFormBody } from "./form-body";

const SIGNATURE_HEADER = "x-mandrill-signature";

function sortEntries(entries: Array<[string, string]>): Array<[string, string]> {
  return [...entries].sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0] < b[0] ? -1 : 1,
  );
}

/**
 * Builds the string Mailchimp Transactional (Mandrill) signs.
 *
 * The canonical string is the registered webhook URL followed by every
 * form parameter name and value, sorted by parameter name, with no
 * separators between them.
 */
export function buildMandrillSigningString(registeredUrl: string, rawBody: string): string {
  const entries = sortEntries(parseFormBody(rawBody));
  return registeredUrl + entries.map(([key, value]) => `${key}${value}`).join("");
}

/**
 * Verifies a Mandrill webhook signature (HMAC-SHA1 over the registered URL
 * and the decoded form parameters, base64 encoded).
 *
 * Mandrill signs with the URL exactly as it was registered, which is not
 * necessarily the URL the Worker observes, so every plausible candidate is
 * tried.
 */
export async function verifyMandrillSignature(
  rawBody: string,
  headers: Headers,
  authKey: string,
  candidateUrls: string[],
): Promise<boolean> {
  const signature = headers.get(SIGNATURE_HEADER);
  if (!signature || !authKey) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authKey),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );

  for (const url of candidateUrls) {
    if (!url) continue;
    const canonical = buildMandrillSigningString(url, rawBody);
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
    const expected = encodeBase64(new Uint8Array(mac));
    if (timingSafeEqualStrings(expected, signature.trim())) return true;
  }

  return false;
}
