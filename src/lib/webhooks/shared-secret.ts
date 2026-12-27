import { decodeBase64, timingSafeEqualStrings } from "./bytes";

/**
 * Verifies a shared-secret webhook credential.
 *
 * Providers that do not sign their payloads (SMTP2GO, Postmark, Mailjet and
 * legacy SparkPost) all document a shared secret delivered as an HTTP
 * credential:
 *
 * - SMTP2GO: `Authorization: Bearer <token>` or HTTP Basic.
 * - Postmark: HTTP Basic (the URL form `https://user:pass@host/path` is
 *   translated into an `Authorization: Basic ...` header by the HTTP client).
 * - Mailjet: HTTP Basic in the callback URL.
 * - SparkPost (legacy): HTTP Basic or OAuth2 bearer.
 *
 * The secret is compared in constant time. For Basic auth the customer may
 * store either the password or the complete base64 credential (SMTP2GO's
 * `auth_header_value` is the base64 of `user:pass`).
 */
export function verifySharedSecret(headers: Headers, secret: string): boolean {
  if (!secret) return false;

  const header = headers.get("authorization");
  if (!header) return false;

  const trimmed = header.trim();

  const bearer = /^Bearer\s+(.+)$/i.exec(trimmed);
  if (bearer?.[1]) {
    return timingSafeEqualStrings(bearer[1].trim(), secret);
  }

  const basic = /^Basic\s+(.+)$/i.exec(trimmed);
  if (basic?.[1]) {
    const encoded = basic[1].trim();
    if (timingSafeEqualStrings(encoded, secret)) return true;

    const decoded = decodeBase64(encoded);
    if (!decoded) return false;

    const text = new TextDecoder().decode(decoded);
    const separator = text.indexOf(":");
    if (separator === -1) return false;

    return timingSafeEqualStrings(text.slice(separator + 1), secret);
  }

  return false;
}
