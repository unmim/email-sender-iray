import { describe, it, expect } from "vitest";
import { encrypt, decrypt, initEncryption } from "@/lib/encryption";
import { env } from "cloudflare:workers";

describe("encryption in the Workers runtime (P0-2 regression)", () => {
  it("lazily initializes from the Workers env binding without an explicit init call", async () => {
    expect(env.MASTER_ENCRYPTION_KEY).toBeDefined();

    const blob = await encrypt("workers-runtime-secret");

    expect(blob).not.toContain("workers-runtime-secret");
    expect(await decrypt(blob)).toBe("workers-runtime-secret");
  });

  it("keeps the explicit env-argument path working for the jobs Worker", async () => {
    initEncryption({ MASTER_ENCRYPTION_KEY: "1f".repeat(32) });

    const blob = await encrypt("jobs-worker-secret");
    expect(await decrypt(blob)).toBe("jobs-worker-secret");
  });
});
