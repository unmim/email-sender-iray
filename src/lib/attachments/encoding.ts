/**
 * Base64 helpers for attachment payloads.
 *
 * Chunked so a 5 MB file never exceeds the argument limit of
 * `String.fromCharCode`, and implemented with the platform `btoa` so the
 * same code runs in Workers, Node, and the browser.
 */

const CHUNK_SIZE = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.subarray(offset, offset + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
