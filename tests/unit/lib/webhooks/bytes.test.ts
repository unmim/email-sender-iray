import { describe, it, expect } from "vitest";
import {
  concatBytes,
  decodeBase64,
  decodeHex,
  encodeBase64,
  timingSafeEqualBytes,
  timingSafeEqualStrings,
} from "@/lib/webhooks/bytes";

describe("decodeHex", () => {
  it("decodes an even-length hex string", () => {
    expect(Array.from(decodeHex("00ff10") ?? [])).toEqual([0, 255, 16]);
  });

  it("accepts uppercase hex", () => {
    expect(Array.from(decodeHex("AABB") ?? [])).toEqual([170, 187]);
  });

  it("returns null for an odd-length string", () => {
    expect(decodeHex("abc")).toBeNull();
  });

  it("returns null for a non-hex string", () => {
    expect(decodeHex("zz")).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(decodeHex("")).toBeNull();
  });
});

describe("decodeBase64", () => {
  it("decodes a base64 string", () => {
    expect(Array.from(decodeBase64(btoa("hello")) ?? [])).toEqual([104, 101, 108, 108, 111]);
  });

  it("returns null for invalid base64", () => {
    expect(decodeBase64("not base64!!")).toBeNull();
  });
});

describe("encodeBase64", () => {
  it("round-trips bytes", () => {
    const bytes = new Uint8Array([1, 2, 250]);
    expect(Array.from(decodeBase64(encodeBase64(bytes)) ?? [])).toEqual([1, 2, 250]);
  });
});

describe("concatBytes", () => {
  it("joins byte arrays in order", () => {
    const merged = concatBytes(new Uint8Array([1]), new Uint8Array([2, 3]));
    expect(Array.from(merged)).toEqual([1, 2, 3]);
  });

  it("returns an empty array when there is nothing to join", () => {
    expect(concatBytes().length).toBe(0);
  });
});

describe("timingSafeEqualBytes", () => {
  it("returns true for identical byte arrays", () => {
    expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  });

  it("returns false for different byte arrays", () => {
    expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
  });

  it("returns false for different lengths", () => {
    expect(timingSafeEqualBytes(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });
});

describe("timingSafeEqualStrings", () => {
  it("returns true for identical strings", () => {
    expect(timingSafeEqualStrings("secret", "secret")).toBe(true);
  });

  it("returns false for different strings", () => {
    expect(timingSafeEqualStrings("secret", "secrets")).toBe(false);
  });
});
