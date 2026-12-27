import { describe, it, expect } from "vitest";

import {
  isSupportedImageMimeType,
  MAX_ATTACHMENTS_PER_PROFILE,
  MAX_ATTACHMENTS_PER_REQUEST,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_BYTES_PER_REQUEST,
  MAX_IMAGE_DIMENSION,
} from "@/lib/attachments/config";

describe("isSupportedImageMimeType", () => {
  it("accepts PNG, JPEG, and WebP", () => {
    expect(isSupportedImageMimeType("image/png")).toBe(true);
    expect(isSupportedImageMimeType("image/jpeg")).toBe(true);
    expect(isSupportedImageMimeType("image/webp")).toBe(true);
  });

  it("rejects any other type", () => {
    expect(isSupportedImageMimeType("image/gif")).toBe(false);
    expect(isSupportedImageMimeType("application/pdf")).toBe(false);
    expect(isSupportedImageMimeType("text/plain")).toBe(false);
    expect(isSupportedImageMimeType("")).toBe(false);
  });
});

describe("attachment limits", () => {
  it("keeps every limit within the verified provider ceilings", () => {
    expect(MAX_ATTACHMENT_BYTES).toBeLessThanOrEqual(10 * 1024 * 1024);
    expect(MAX_ATTACHMENT_BYTES_PER_REQUEST).toBeLessThanOrEqual(20 * 1024 * 1024);
    expect(MAX_IMAGE_DIMENSION).toBeLessThanOrEqual(8000);
    expect(MAX_ATTACHMENTS_PER_REQUEST).toBeGreaterThan(0);
    expect(MAX_ATTACHMENTS_PER_PROFILE).toBeGreaterThanOrEqual(MAX_ATTACHMENTS_PER_REQUEST);
  });
});
