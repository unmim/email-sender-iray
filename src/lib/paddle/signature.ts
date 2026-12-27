/**
 * Paddle Billing webhook signature verification.
 *
 * Paddle sends webhooks with a `Paddle-Signature` header in the format:
 *   ts=<unix timestamp in SECONDS>;h1=<hex HMAC>
 *
 * The HMAC is SHA-256 over the string `<ts>:<raw request body>`, keyed with
 * the webhook secret of the destination. Paddle may send multiple `h1`
 * values during secret rotation, so every h1 is checked. Verification also
 * rejects stale timestamps (default tolerance: 5 minutes) to mitigate
 * replay attacks.
 *
 * Source: https://developer.paddle.com/webhooks/about/signature-verification
 * Uses WebCrypto only (crypto.subtle) — Cloudflare Workers compatible.
 */

const DEFAULT_TOLERANCE_SECONDS = 300;

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface VerifyPaddleSignatureOptions {
  toleranceSeconds?: number;
  now?: number;
}

export async function verifyPaddleSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  options: VerifyPaddleSignatureOptions = {},
): Promise<boolean> {
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const now = options.now ?? Date.now();

  if (!signatureHeader || !secret) return false;

  let timestamp: string | null = null;
  const providedHmacs: string[] = [];
  for (const part of signatureHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = part.slice(0, separatorIndex).trim();
    const value = part.slice(separatorIndex + 1).trim();
    if (key === "ts") timestamp = value;
    if (key === "h1") providedHmacs.push(value);
  }

  if (!timestamp || providedHmacs.length === 0) return false;

  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(now / 1000 - timestampSeconds) > toleranceSeconds) return false;

  const expectedHmac = await hmacSha256Hex(secret, `${timestamp}:${rawBody}`);

  return providedHmacs.some((hmac) => timingSafeEqualHex(expectedHmac, hmac.toLowerCase()));
}
