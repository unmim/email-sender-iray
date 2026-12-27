import { describe, it, expect, beforeEach } from "vitest";
import { generateKey, encrypt, decrypt, initEncryption } from "@/lib/encryption";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

describe("encryption", () => {
  beforeEach(() => {
    // Reset the cached master key so each test starts clean.
    delete (globalThis as Record<string, unknown>).__masterEncryptionKey;
  });

  describe("generateKey", () => {
    it("returns a 64-character hex string", () => {
      const key = generateKey();
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    });

    it("returns different keys on each call", () => {
      expect(generateKey()).not.toBe(generateKey());
    });
  });

  describe("encrypt/decrypt with explicit key", () => {
    it("round-trips a string", async () => {
      const keyBytes = Uint8Array.from(TEST_KEY.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
      const blob = await encrypt("hello world", keyBytes);
      const plaintext = await decrypt(blob, keyBytes);
      expect(plaintext).toBe("hello world");
    });

    it("uses a fresh IV per encryption", async () => {
      const keyBytes = Uint8Array.from(TEST_KEY.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
      const a = await encrypt("same", keyBytes);
      const b = await encrypt("same", keyBytes);
      expect(a).not.toBe(b);
    });
  });

  describe("master key lazy initialization", () => {
    it("initializes from the MASTER_ENCRYPTION_KEY env var", async () => {
      initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
      const blob = await encrypt("env-backed");
      const plaintext = await decrypt(blob);
      expect(plaintext).toBe("env-backed");
    });

    it("throws when no key is configured", async () => {
      const prev = process.env.MASTER_ENCRYPTION_KEY;
      delete process.env.MASTER_ENCRYPTION_KEY;
      try {
        expect(() => initEncryption()).toThrow(/MASTER_ENCRYPTION_KEY/);
      } finally {
        if (prev !== undefined) process.env.MASTER_ENCRYPTION_KEY = prev;
      }
    });

    it("rejects a key with the wrong length", async () => {
      expect(() => initEncryption({ MASTER_ENCRYPTION_KEY: "abc" })).toThrow(/64-character hex/);
    });
  });
});
