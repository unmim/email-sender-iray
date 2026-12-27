import { describe, it, expect } from "vitest";
import { derToRawEcdsaSignature, parseDer, readOid } from "@/lib/webhooks/asn1";
import { encodeInteger, encodeOid, encodeSequence } from "./der-fixtures";

describe("parseDer", () => {
  it("parses a sequence and its children", () => {
    const der = encodeSequence([
      encodeInteger(new Uint8Array([1])),
      encodeInteger(new Uint8Array([2])),
    ]);

    const parsed = parseDer(der);

    expect(parsed).not.toBeNull();
    expect(parsed?.node.tag).toBe(0x30);
    expect(parsed?.node.children).toHaveLength(2);
  });

  it("returns null for truncated input", () => {
    expect(parseDer(new Uint8Array([0x30, 0x05, 0x02]))).toBeNull();
  });

  it("returns null for an indefinite length encoding", () => {
    expect(parseDer(new Uint8Array([0x30, 0x80, 0x00, 0x00]))).toBeNull();
  });
});

describe("derToRawEcdsaSignature", () => {
  it("converts a DER signature into the fixed-width r||s form", () => {
    const der = encodeSequence([
      encodeInteger(new Uint8Array([0x01, 0x02])),
      encodeInteger(new Uint8Array([0x03])),
    ]);

    const raw = derToRawEcdsaSignature(der, 32);

    expect(raw).not.toBeNull();
    expect(raw).toHaveLength(64);
    expect(Array.from(raw?.slice(0, 30) ?? [])).toEqual(new Array(30).fill(0));
    expect(Array.from(raw?.slice(30, 32) ?? [])).toEqual([1, 2]);
    expect(Array.from(raw?.slice(63) ?? [])).toEqual([3]);
  });

  it("rejects a signature that does not fit the curve size", () => {
    const der = encodeSequence([
      encodeInteger(new Uint8Array([1, 2, 3, 4])),
      encodeInteger(new Uint8Array([1])),
    ]);

    expect(derToRawEcdsaSignature(der, 2)).toBeNull();
  });

  it("rejects a malformed signature", () => {
    expect(derToRawEcdsaSignature(new Uint8Array([0x30, 0x01, 0x00]), 32)).toBeNull();
  });
});

describe("readOid", () => {
  it("decodes an object identifier into dotted decimal form", () => {
    const der = encodeOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]);
    const parsed = parseDer(der);

    expect(parsed).not.toBeNull();
    expect(readOid(parsed!.node)).toBe("1.2.840.113549.1.1.11");
  });

  it("decodes a two arc object identifier", () => {
    const der = encodeOid([0x55, 0x04, 0x0a]);
    const parsed = parseDer(der);

    expect(parsed).not.toBeNull();
    expect(readOid(parsed!.node)).toBe("2.5.4.10");
  });

  it("returns null for a value that is not an object identifier", () => {
    const parsed = parseDer(encodeInteger(new Uint8Array([1])));

    expect(parsed).not.toBeNull();
    expect(readOid(parsed!.node)).toBeNull();
  });
});
