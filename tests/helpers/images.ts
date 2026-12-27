/**
 * Minimal, valid image byte fixtures for tests.
 *
 * The files carry only the container headers the inspector reads — no pixel
 * data — which keeps the fixtures tiny while still exercising the real
 * magic-byte detection and dimension parsing.
 */

export function pngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

export function jpegBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set([0xff, 0xd8, 0xff, 0xc0], 0);
  bytes.set([0x00, 0x11, 0x08], 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  bytes[11] = 3;
  return bytes;
}

export function webpBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  const ascii = (text: string, offset: number) => {
    for (let index = 0; index < text.length; index += 1) {
      bytes[offset + index] = text.charCodeAt(index);
    }
  };
  ascii("RIFF", 0);
  ascii("WEBP", 8);
  ascii("VP8X", 12);
  bytes[16] = 10;
  bytes[24] = (width - 1) & 0xff;
  bytes[25] = ((width - 1) >> 8) & 0xff;
  bytes[26] = ((width - 1) >> 16) & 0xff;
  bytes[27] = (height - 1) & 0xff;
  bytes[28] = ((height - 1) >> 8) & 0xff;
  bytes[29] = ((height - 1) >> 16) & 0xff;
  return bytes;
}

/** A file that is not an image at all (PDF magic bytes). */
export function nonImageBytes(): Uint8Array {
  return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
}

/** A WebP file using the lossy `VP8 ` chunk. */
export function webpLossyBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  const ascii = (text: string, offset: number) => {
    for (let index = 0; index < text.length; index += 1) {
      bytes[offset + index] = text.charCodeAt(index);
    }
  };
  ascii("RIFF", 0);
  ascii("WEBP", 8);
  ascii("VP8 ", 12);
  bytes[23] = 0x9d;
  bytes[24] = 0x01;
  bytes[25] = 0x2a;
  const view = new DataView(bytes.buffer);
  view.setUint16(26, width & 0x3fff, true);
  view.setUint16(28, height & 0x3fff, true);
  return bytes;
}

/** A WebP file using the lossless `VP8L` chunk. */
export function webpLosslessBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(25);
  const ascii = (text: string, offset: number) => {
    for (let index = 0; index < text.length; index += 1) {
      bytes[offset + index] = text.charCodeAt(index);
    }
  };
  ascii("RIFF", 0);
  ascii("WEBP", 8);
  ascii("VP8L", 12);
  bytes[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  const view = new DataView(bytes.buffer);
  view.setUint32(21, bits >>> 0, true);
  return bytes;
}

/** A JPEG that carries an APP0 segment before the frame header. */
export function jpegWithApp0Bytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(29);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, 16, false);
  bytes[20] = 0xff;
  bytes[21] = 0xc0;
  view.setUint16(22, 17, false);
  bytes[24] = 0x08;
  view.setUint16(25, height, false);
  view.setUint16(27, width, false);
  return bytes;
}
