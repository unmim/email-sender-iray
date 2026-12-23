import { describe, it, expect } from "vitest";

import { inspectImage, ImageInspectionError } from "@/lib/attachments/image-inspect";
import { MAX_ATTACHMENT_BYTES, MAX_IMAGE_DIMENSION } from "@/lib/attachments/config";
import {
  jpegBytes,
  jpegWithApp0Bytes,
  nonImageBytes,
  pngBytes,
  webpBytes,
  webpLosslessBytes,
  webpLossyBytes,
} from "../../../helpers/images";

describe("inspectImage", () => {
  it("detects a PNG from its magic bytes and reads its dimensions", () => {
    const result = inspectImage(pngBytes(1200, 800));

    expect(result).toEqual({
      mimeType: "image/png",
      width: 1200,
      height: 800,
      byteSize: 24,
    });
  });

  it("detects a JPEG from its magic bytes and reads its dimensions", () => {
    const result = inspectImage(jpegBytes(640, 480));

    expect(result).toMatchObject({ mimeType: "image/jpeg", width: 640, height: 480 });
  });

  it("detects a WebP from its magic bytes and reads its dimensions", () => {
    const result = inspectImage(webpBytes(300, 200));

    expect(result).toMatchObject({ mimeType: "image/webp", width: 300, height: 200 });
  });

  it("detects a lossy WebP from its VP8 chunk", () => {
    const result = inspectImage(webpLossyBytes(640, 360));

    expect(result).toMatchObject({ mimeType: "image/webp", width: 640, height: 360 });
  });

  it("detects a lossless WebP from its VP8L chunk", () => {
    const result = inspectImage(webpLosslessBytes(800, 600));

    expect(result).toMatchObject({ mimeType: "image/webp", width: 800, height: 600 });
  });

  it("reads a JPEG that carries a segment before the frame header", () => {
    const result = inspectImage(jpegWithApp0Bytes(1024, 768));

    expect(result).toMatchObject({ mimeType: "image/jpeg", width: 1024, height: 768 });
  });

  it("ignores the declared type and reports the type found in the bytes", () => {
    const result = inspectImage(pngBytes(10, 10));

    expect(result.mimeType).toBe("image/png");
  });

  it("rejects an empty file", () => {
    expect(() => inspectImage(new Uint8Array(0))).toThrowError(
      expect.objectContaining({ code: "EMPTY_FILE" }),
    );
  });

  it("rejects a file larger than the per-file cap", () => {
    const oversized = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);

    try {
      inspectImage(oversized);
      expect.unreachable("expected TOO_LARGE");
    } catch (error) {
      expect(error).toBeInstanceOf(ImageInspectionError);
      expect((error as ImageInspectionError).code).toBe("TOO_LARGE");
    }
  });

  it("rejects a file that is not a supported image", () => {
    try {
      inspectImage(nonImageBytes());
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a file too short to carry any image signature", () => {
    try {
      inspectImage(new Uint8Array([0x89, 0x50, 0x4e]));
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a WebP whose chunk is not a known variant", () => {
    const unknown = webpBytes(300, 200);
    unknown.set([0x56, 0x50, 0x38, 0x5a], 12);

    try {
      inspectImage(unknown);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a WebP whose header is truncated", () => {
    const truncated = webpBytes(300, 200).slice(0, 20);

    try {
      inspectImage(truncated);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a JPEG without a start-of-image marker", () => {
    const notJpeg = new Uint8Array(20);
    notJpeg.set([0xff, 0xd9, 0xff, 0xc0], 0);

    try {
      inspectImage(notJpeg);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a JPEG that ends before the frame header", () => {
    const truncated = jpegBytes(640, 480).slice(0, 8);

    try {
      inspectImage(truncated);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a JPEG that reaches the start of scan without a frame header", () => {
    const scan = new Uint8Array(20);
    scan.set([0xff, 0xd8, 0xff, 0xda], 0);

    try {
      inspectImage(scan);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a PNG whose dimensions are zero", () => {
    try {
      inspectImage(pngBytes(0, 0));
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a PNG whose header is truncated before the dimensions", () => {
    try {
      inspectImage(pngBytes(1200, 800).slice(0, 18));
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects a PNG signature without a readable IHDR chunk", () => {
    const broken = pngBytes(10, 10);
    broken.set([0x49, 0x44, 0x41, 0x54], 12);

    try {
      inspectImage(broken);
      expect.unreachable("expected UNSUPPORTED_TYPE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("UNSUPPORTED_TYPE");
    }
  });

  it("rejects an image wider than the dimension cap", () => {
    try {
      inspectImage(pngBytes(MAX_IMAGE_DIMENSION + 1, 100));
      expect.unreachable("expected DIMENSIONS_TOO_LARGE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("DIMENSIONS_TOO_LARGE");
    }
  });

  it("rejects an image taller than the dimension cap", () => {
    try {
      inspectImage(jpegBytes(100, MAX_IMAGE_DIMENSION + 1));
      expect.unreachable("expected DIMENSIONS_TOO_LARGE");
    } catch (error) {
      expect((error as ImageInspectionError).code).toBe("DIMENSIONS_TOO_LARGE");
    }
  });

  it("accepts an image exactly at the dimension cap", () => {
    expect(inspectImage(pngBytes(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION))).toMatchObject({
      width: MAX_IMAGE_DIMENSION,
      height: MAX_IMAGE_DIMENSION,
    });
  });
});
