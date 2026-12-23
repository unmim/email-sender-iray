import { decodeHex, timingSafeEqualBytes } from "./bytes";

export interface MailgunSignature {
  token: string;
  timestamp: string;
  signature: string;
}

const DEFAULT_TOLERANCE_SECONDS = 86_400;

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Reads the `signature` object Mailgun attaches to an event webhook.
 *
 * The signature values sit next to the event fields, either at the top level
 * of the payload or inside the legacy `event-data` envelope.
 */
export function readMailgunSignature(payload: unknown): MailgunSignature | null {
  if (!payload || typeof payload !== "object") return null;

  const container = payload as Record<string, unknown>;
  const eventData = container["event-data"];
  const candidate =
    container.signature ??
    (eventData && typeof eventData === "object"
      ? (eventData as Record<string, unknown>).signature
      : undefined);
  if (!candidate || typeof candidate !== "object") return null;

  const signature = candidate as Record<string, unknown>;
  const token = readString(signature.token);
  const timestamp = readString(signature.timestamp);
  const value = readString(signature.signature);
  if (!token || !timestamp || !value) return null;

  return { token, timestamp, signature: value };
}

/**
 * Verifies Mailgun's event webhook signature.
 *
 * Mailgun signs `timestamp + token` (no separator) with HMAC-SHA256 keyed
 * with the account's HTTP webhook signing key and sends the hex digest.
 */
export async function verifyMailgunSignature(
  payload: unknown,
  signingKey: string,
  options: { now?: number; toleranceSeconds?: number } = {},
): Promise<boolean> {
  if (!signingKey) return false;

  const signature = readMailgunSignature(payload);
  if (!signature) return false;

  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const now = options.now ?? Date.now();
  const timestampSeconds = Number(signature.timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(Math.floor(now / 1000) - timestampSeconds) > toleranceSeconds) return false;

  const expected = await hmacSha256Hex(signingKey, `${signature.timestamp}${signature.token}`);
  const expectedBytes = decodeHex(expected);
  const actualBytes = decodeHex(signature.signature);
  if (!expectedBytes || !actualBytes) return false;

  return timingSafeEqualBytes(expectedBytes, actualBytes);
}

async function hmacSha256Hex(key: string, payload: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(key);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(mac))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
