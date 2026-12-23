import { describe, it, expect } from "vitest";

import { bytesToBase64 } from "@/lib/attachments/encoding";

describe("bytesToBase64", () => {
  it("encodes a small payload", () => {
    expect(bytesToBase64(new Uint8Array([104, 101, 108, 108, 111]))).toBe("aGVsbG8=");
  });

  it("encodes an empty payload", () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe("");
  });

  it("encodes a payload larger than the chunk size", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 17);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = index % 256;
    }

    const encoded = bytesToBase64(bytes);

    expect(encoded.length).toBe(Math.ceil((bytes.length * 4) / 3));
    expect(atob(encoded).length).toBe(bytes.length);
  });
});
