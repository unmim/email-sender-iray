/**
 * WebCrypto helpers for Cloudflare Workers.
 *
 * Workers do not expose Node's `crypto` module (randomBytes, createHash).
 * These wrap the WebCrypto `crypto` global (getRandomValues, subtle.digest)
 * which is available in both Workers and Node 18+.
 */

export function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Type-safe JSON.parse with a fallback. Never returns `any`.
 */
export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
