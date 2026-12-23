/**
 * AES-256-GCM encryption/decryption utilities for Cloudflare Workers.
 *
 * Uses the WebCrypto API (crypto.subtle) which is available natively
 * in both Cloudflare Workers and Node 18+.
 *
 * Design:
 * - The master encryption key is loaded from the environment variable
 *   MASTER_ENCRYPTION_KEY (a 64-character hex string = 32 bytes).
 * - Each piece of sensitive data (provider credentials, webhook secrets)
 *   is encrypted with a fresh random IV every time.
 * - The output is a base64-encoded JSON object: { ciphertext, iv, tag }
 *   where tag is the 16-byte GCM authentication tag.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt
 */

import { env as workersEnv } from "cloudflare:workers";

type EncryptedBlob = {
  ciphertext: string;
  iv: string;
  tag: string;
};

/**
 * Retrieves and caches the master encryption key from the environment.
 * Lazily initializes the key cache on first use, so callers do not need to
 * invoke initEncryption() explicitly.
 * Throws if MASTER_ENCRYPTION_KEY is not set or is not a valid 32-byte hex string.
 */
function getMasterKey(): Uint8Array {
  const hex = (globalThis as any).__masterEncryptionKey;
  if (!hex) {
    initEncryption();
    return getMasterKey();
  }
  return hexToBytes(hex);
}

export function getMasterEncryptionKeyHex(): string {
  const hex = (globalThis as any).__masterEncryptionKey;
  if (!hex) {
    initEncryption();
    return (globalThis as any).__masterEncryptionKey as string;
  }
  return hex;
}

/**
 * Converts a hex string to a Uint8Array.
 */
function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error("Invalid hex string: length must be even");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

/**
 * Converts a Uint8Array to a base64 string.
 * Works in both Workers and browser/Node environments.
 */
function bytesToBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
}

/**
 * Converts a base64 string to a Uint8Array.
 */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Imports a raw AES-256 key for use with crypto.subtle.
 */
async function importKey(key: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", key, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Encrypts a plaintext string using AES-256-GCM.
 *
 * @param plaintext - The string to encrypt
 * @param key - A 32-byte Uint8Array key (or null to use the master key)
 * @returns A JSON string with { ciphertext, iv, tag } (all base64 encoded)
 */
export async function encrypt(plaintext: string, key?: Uint8Array): Promise<string> {
  const rawKey = key ?? getMasterKey();
  const cryptoKey = await importKey(rawKey);

  // Generate a fresh 12-byte IV (nonce) for each encryption
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
    },
    cryptoKey,
    new TextEncoder().encode(plaintext),
  );

  // The result is [ciphertext + tag] concatenated.
  // Split them: tag is the last 16 bytes.
  const encryptedBytes = new Uint8Array(encrypted);
  const ciphertext = encryptedBytes.slice(0, -16);
  const tag = encryptedBytes.slice(-16);

  const blob: EncryptedBlob = {
    ciphertext: bytesToBase64(ciphertext),
    iv: bytesToBase64(iv),
    tag: bytesToBase64(tag),
  };

  return JSON.stringify(blob);
}

/**
 * Decrypts an AES-256-GCM encrypted blob.
 *
 * @param encryptedJson - The JSON string produced by encrypt()
 * @param key - A 32-byte Uint8Array key (or null to use the master key)
 * @returns The decrypted plaintext string
 */
export async function decrypt(encryptedJson: string, key?: Uint8Array): Promise<string> {
  const rawKey = key ?? getMasterKey();
  const cryptoKey = await importKey(rawKey);

  const blob: EncryptedBlob = JSON.parse(encryptedJson);

  const ciphertext = base64ToBytes(blob.ciphertext);
  const iv = base64ToBytes(blob.iv);
  const tag = base64ToBytes(blob.tag);

  // Reassemble [ciphertext + tag] for WebCrypto
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
    },
    cryptoKey,
    combined,
  );

  return new TextDecoder().decode(decrypted);
}

/**
 * Encrypts binary data (attachment bytes) with AES-256-GCM.
 *
 * The returned payload is a self-describing envelope:
 * `[version byte][12-byte IV][ciphertext][16-byte GCM tag]`.
 * The version byte lets a future format change fail loudly instead of
 * decrypting garbage.
 */
export async function encryptBytes(plaintext: Uint8Array): Promise<Uint8Array> {
  const rawKey = getMasterKey();
  const cryptoKey = await importKey(rawKey);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const source = new Uint8Array(plaintext.byteLength);
  source.set(plaintext);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, source);
  const body = new Uint8Array(encrypted);
  const envelope = new Uint8Array(1 + iv.byteLength + body.byteLength);
  envelope[0] = 1;
  envelope.set(iv, 1);
  envelope.set(body, 1 + iv.byteLength);
  return envelope;
}

/**
 * Decrypts a payload produced by `encryptBytes`.
 */
export async function decryptBytes(payload: Uint8Array): Promise<Uint8Array> {
  if (payload.length < 14 || payload[0] !== 1) {
    throw new Error("Invalid encrypted attachment payload");
  }
  const rawKey = getMasterKey();
  const cryptoKey = await importKey(rawKey);
  const iv = payload.slice(1, 13);
  const body = payload.slice(13);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, cryptoKey, body);
  return new Uint8Array(decrypted);
}

/**
 * Generates a random 32-byte key suitable for AES-256.
 * Returns as a hex string (64 characters).
 */
export function generateKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Initializes the master encryption key cache from the environment.
 * Must be called once at startup (e.g., in the Worker fetch handler
 * or at the top level of a Next.js route handler), or lazily by
 * getMasterKey().
 *
 * Resolution order:
 * 1. Explicit env argument (used by the jobs Worker, which receives env
 *    via its handler and must not rely on ambient access).
 * 2. The Workers binding (import { env } from "cloudflare:workers") —
 *    the only path that works inside the app Worker in production.
 * 3. process.env (local Node/vitest development, where Vite loads
 *    .env.local into process.env).
 */
export function initEncryption(env?: { MASTER_ENCRYPTION_KEY?: string }): void {
  let keyHex: string | undefined;

  if (env?.MASTER_ENCRYPTION_KEY) {
    keyHex = env.MASTER_ENCRYPTION_KEY;
  } else if (workersEnv?.MASTER_ENCRYPTION_KEY) {
    keyHex = workersEnv.MASTER_ENCRYPTION_KEY;
  } else if (typeof process !== "undefined") {
    keyHex = process.env?.MASTER_ENCRYPTION_KEY;
  }

  if (!keyHex) {
    throw new Error(
      "MASTER_ENCRYPTION_KEY environment variable is not set. " +
        "Generate one with: openssl rand -hex 32",
    );
  }

  if (keyHex.length !== 64) {
    throw new Error(
      "MASTER_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). " +
        `Got ${keyHex.length} characters.`,
    );
  }

  (globalThis as any).__masterEncryptionKey = keyHex;
}
