const DEFAULT_TOLERANCE_SECONDS = 300;

export interface StandardWebhookHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export interface VerifyStandardWebhooksOptions {
  toleranceSeconds?: number;
  now?: number;
}

function decodeSigningSecret(secret: string): Uint8Array {
  const base64 = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacSha256Base64(keyBytes: Uint8Array, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

function timingSafeEqualBase64(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signStandardWebhooks(
  id: string,
  timestamp: string,
  rawBody: string,
  secret: string,
): Promise<string> {
  const keyBytes = decodeSigningSecret(secret);
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  const mac = await hmacSha256Base64(keyBytes, signedContent);
  return `v1,${mac}`;
}

export async function verifyStandardWebhooks(
  rawBody: string,
  headers: StandardWebhookHeaders,
  secret: string,
  options: VerifyStandardWebhooksOptions = {},
): Promise<boolean> {
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const now = options.now ?? Date.now();

  if (!secret || !headers.id || !headers.timestamp || !headers.signature) {
    return false;
  }

  const timestampSeconds = Number(headers.timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(Math.floor(now / 1000) - timestampSeconds) > toleranceSeconds) {
    return false;
  }

  let keyBytes: Uint8Array;
  try {
    keyBytes = decodeSigningSecret(secret);
  } catch {
    return false;
  }
  if (keyBytes.length === 0) return false;

  const signedContent = `${headers.id}.${headers.timestamp}.${rawBody}`;
  const expected = await hmacSha256Base64(keyBytes, signedContent);

  for (const candidate of headers.signature.trim().split(/\s+/)) {
    if (!candidate.startsWith("v1,")) continue;
    if (timingSafeEqualBase64(expected, candidate.slice(3))) return true;
  }
  return false;
}
