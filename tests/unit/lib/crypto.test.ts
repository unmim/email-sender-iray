import { describe, it, expect } from "vitest";
import { randomHex, sha256Hex, parseJson } from "@/lib/crypto";

describe("randomHex", () => {
  it("returns hex string of length bytes * 2", () => {
    expect(randomHex(16)).toMatch(/^[0-9a-f]{32}$/);
    expect(randomHex(32)).toMatch(/^[0-9a-f]{64}$/);
    expect(randomHex(1)).toMatch(/^[0-9a-f]{2}$/);
  });

  it("returns unique values", () => {
    expect(randomHex(8)).not.toBe(randomHex(8));
  });
});

describe("sha256Hex", () => {
  it("matches known SHA-256 of empty string", async () => {
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("matches known SHA-256 of 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("parseJson", () => {
  it("parses valid JSON", () => {
    expect(parseJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(parseJson("[1,2]", [])).toEqual([1, 2]);
  });

  it("returns fallback for null, undefined, and empty string", () => {
    expect(parseJson(null, "fb")).toBe("fb");
    expect(parseJson(undefined, "fb")).toBe("fb");
    expect(parseJson("", "fb")).toBe("fb");
  });

  it("returns fallback for invalid JSON", () => {
    expect(parseJson("{not json", { ok: false })).toEqual({ ok: false });
  });
});
