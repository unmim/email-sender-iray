/**
 * Untrusted image inspection (Phase FB, FB.3).
 *
 * Uploaded files are never trusted: the MIME type is detected from the
 * file's magic bytes (the client-declared type is ignored) and the pixel
 * dimensions are parsed from the container header. Anything that is not a
 * real PNG/JPEG/WebP image, is too large, or exceeds the dimension cap is
 * rejected before a single byte is stored.
 *
 * The parsers only read header bytes — no image is ever decoded, so a
 * decompression bomb cannot exhaust the Worker.
 */

import { MAX_ATTACHMENT_BYTES, MAX_IMAGE_DIMENSION, type SupportedImageMimeType } from "./config";

export type ImageInspectionErrorCode =
  "EMPTY_FILE" | "UNSUPPORTED_TYPE" | "TOO_LARGE" | "INVALID_IMAGE" | "DIMENSIONS_TOO_LARGE";

export class ImageInspectionError extends Error {
  readonly code: ImageInspectionErrorCode;

  constructor(code: ImageInspectionErrorCode, message: string) {
    super(message);
    this.name = "ImageInspectionError";
    this.code = code;
  }
}

export interface InspectedImage {
  mimeType: SupportedImageMimeType;
  width: number;
  height: number;
  byteSize: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (offset + length > bytes.length) return "";
  let out = "";
  for (let index = offset; index < offset + length; index += 1) {
    out += String.fromCharCode(bytes[index] ?? 0);
  }
  return out;
}

function readUint16BE(bytes: Uint8Array, offset: number): number | null {
  if (offset + 2 > bytes.length) return null;
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, offset: number): number | null {
  if (offset + 4 > bytes.length) return null;
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readUint16LE(bytes: Uint8Array, offset: number): number | null {
  if (offset + 2 > bytes.length) return null;
  return ((bytes[offset + 1] ?? 0) << 8) | (bytes[offset] ?? 0);
}

function readUint32LE(bytes: Uint8Array, offset: number): number | null {
  if (offset + 4 > bytes.length) return null;
  return (
    (((bytes[offset + 3] ?? 0) << 24) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 1] ?? 0) << 8) |
      (bytes[offset] ?? 0)) >>>
    0
  );
}

function readUint24LE(bytes: Uint8Array, offset: number): number | null {
  if (offset + 3 > bytes.length) return null;
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function inspectPng(bytes: Uint8Array): { width: number; height: number } | null {
  if (!startsWith(bytes, PNG_SIGNATURE)) return null;
  if (asciiAt(bytes, 12, 4) !== "IHDR") return null;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width === null || height === null || width === 0 || height === 0) return null;
  return { width, height };
}

function isStartOfFrame(marker: number): boolean {
  if (marker < 0xc0 || marker > 0xcf) return false;
  return marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function inspectJpeg(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    if (marker === undefined) return null;
    offset += 1;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength === null || segmentLength < 2) return null;
    if (isStartOfFrame(marker)) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width === null || height === null || width === 0 || height === 0) return null;
      return { width, height };
    }
    offset += segmentLength;
  }
  return null;
}

function inspectWebp(bytes: Uint8Array): { width: number; height: number } | null {
  if (asciiAt(bytes, 0, 4) !== "RIFF" || asciiAt(bytes, 8, 4) !== "WEBP") return null;
  const chunk = asciiAt(bytes, 12, 4);
  if (chunk === "VP8X") {
    const width = readUint24LE(bytes, 24);
    const height = readUint24LE(bytes, 27);
    if (width === null || height === null) return null;
    return { width: width + 1, height: height + 1 };
  }
  if (chunk === "VP8 ") {
    const width = readUint16LE(bytes, 26);
    const height = readUint16LE(bytes, 28);
    if (width === null || height === null) return null;
    return { width: width & 0x3fff, height: height & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = readUint32LE(bytes, 21);
    if (bits === null) return null;
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

/**
 * Detects the real image type and dimensions from the file's own bytes.
 *
 * Throws `ImageInspectionError` for every rejected upload so callers can map
 * the failure to a user-facing message without inspecting the raw content.
 */
export function inspectImage(bytes: Uint8Array): InspectedImage {
  if (bytes.length === 0) {
    throw new ImageInspectionError("EMPTY_FILE", "The selected file is empty");
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new ImageInspectionError(
      "TOO_LARGE",
      `Images must be ${Math.floor(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB or smaller`,
    );
  }

  const detected = detectImage(bytes);
  if (!detected) {
    throw new ImageInspectionError(
      "UNSUPPORTED_TYPE",
      "Only PNG, JPEG, and WebP images can be attached",
    );
  }

  if (detected.width > MAX_IMAGE_DIMENSION || detected.height > MAX_IMAGE_DIMENSION) {
    throw new ImageInspectionError(
      "DIMENSIONS_TOO_LARGE",
      `Images must be at most ${MAX_IMAGE_DIMENSION}px on each side`,
    );
  }

  return {
    mimeType: detected.mimeType,
    width: detected.width,
    height: detected.height,
    byteSize: bytes.length,
  };
}

function detectImage(
  bytes: Uint8Array,
): { mimeType: SupportedImageMimeType; width: number; height: number } | null {
  const png = inspectPng(bytes);
  if (png) return { mimeType: "image/png", ...png };
  const jpeg = inspectJpeg(bytes);
  if (jpeg) return { mimeType: "image/jpeg", ...jpeg };
  const webp = inspectWebp(bytes);
  if (webp) return { mimeType: "image/webp", ...webp };
  return null;
}
