import { describe, it, expect, beforeAll } from "vitest";
import { encryptCredentials, decryptCredentials } from "@/lib/provider-credentials";
import { initEncryption } from "@/lib/encryption";
import { fakeResendApiKey } from "../../helpers/fake-keys";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

beforeAll(() => {
  process.env.MASTER_ENCRYPTION_KEY = TEST_KEY;
  initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
});

describe("encryptCredentials / decryptCredentials", () => {
  it("round-trips a credentials object", async () => {
    const credentials = { api_key: fakeResendApiKey("credentials"), domain: "mg.example.com" };
    const blob = await encryptCredentials(credentials);

    expect(typeof blob).toBe("string");
    expect(blob).not.toContain(credentials.api_key);

    await expect(decryptCredentials(blob)).resolves.toEqual(credentials);
  });

  it("produces different ciphertext for the same plaintext (IV)", async () => {
    const credentials = { api_key: "same" };
    const a = await encryptCredentials(credentials);
    const b = await encryptCredentials(credentials);
    expect(a).not.toBe(b);
  });

  it("throws when decrypting garbage", async () => {
    await expect(decryptCredentials("not-an-encrypted-blob")).rejects.toThrow();
  });
});
