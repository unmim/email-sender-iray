/**
 * Signed checkout tokens embedded in Paddle `custom_data`.
 *
 * Paddle copies transaction custom_data onto the created subscription and
 * echoes it back in subscription webhook events. Because the hosted checkout
 * page is public, that echo can be tampered with by a buyer who opens a
 * checkout with modified custom_data — so ESIray never trusts raw
 * `custom_data.organizationId` / `planSlug`. Instead, the server mints a
 * short-lived HMAC-signed token binding {organizationId, planSlug} and the
 * webhook processor verifies the signature before honoring it.
 *
 * Token format: `v1.<base64url(payloadJSON)>.<hmacSha256Hex("v1.<base64url>")>`
 */

import { getMasterEncryptionKeyHex } from "@/lib/encryption";

const TOKEN_VERSION = "v1";
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export interface CheckoutTokenPayload {
  organizationId: string;
  planSlug: string;
  expiresAt: number;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function signCheckoutToken(
  payload: Omit<CheckoutTokenPayload, "expiresAt">,
  now: number = Date.now(),
): Promise<string> {
  const fullPayload: CheckoutTokenPayload = {
    ...payload,
    expiresAt: now + TOKEN_TTL_MS,
  };
  const encoded = toBase64Url(JSON.stringify(fullPayload));
  const mac = await hmacSha256Hex(getMasterEncryptionKeyHex(), `${TOKEN_VERSION}.${encoded}`);
  return `${TOKEN_VERSION}.${encoded}.${mac}`;
}

export async function verifyCheckoutToken(
  token: unknown,
  now: number = Date.now(),
): Promise<CheckoutTokenPayload | null> {
  if (typeof token !== "string" || token.length === 0) return null;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;

  const encoded = parts[1];
  const mac = parts[2];
  if (!encoded || !mac) return null;
  const secret = getMasterEncryptionKeyHex();
  const expected = await hmacSha256Hex(secret, `${TOKEN_VERSION}.${encoded}`);
  if (!timingSafeEqualHex(expected, mac)) return null;

  let payload: CheckoutTokenPayload;
  try {
    payload = JSON.parse(fromBase64Url(encoded)) as CheckoutTokenPayload;
  } catch {
    return null;
  }

  if (
    typeof payload.organizationId !== "string" ||
    typeof payload.planSlug !== "string" ||
    typeof payload.expiresAt !== "number" ||
    !Number.isFinite(payload.expiresAt)
  ) {
    return null;
  }
  if (payload.expiresAt < now) return null;

  return payload;
}
