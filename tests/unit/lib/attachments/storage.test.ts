import { describe, it, expect, beforeEach } from "vitest";

import { env } from "cloudflare:workers";
import {
  buildAttachmentObjectKey,
  getAttachmentBucket,
  loadAttachmentBytes,
  removeAttachmentObject,
  storeAttachmentBytes,
  type AttachmentBucket,
} from "@/lib/attachments/storage";
import { AttachmentStorageError } from "@/lib/attachments/errors";
import { initEncryption } from "@/lib/encryption";

class FakeBucket implements AttachmentBucket {
  readonly objects = new Map<string, Uint8Array>();
  failOnPut = false;
  failOnDelete = false;

  async put(key: string, value: Uint8Array): Promise<void> {
    if (this.failOnPut) throw new Error("R2 write failed");
    this.objects.set(key, value);
  }

  async get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const copy = stored.slice();
    return {
      arrayBuffer: async () =>
        copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
    };
  }

  async delete(key: string): Promise<void> {
    if (this.failOnDelete) throw new Error("R2 delete failed");
    this.objects.delete(key);
  }
}

const KEY = buildAttachmentObjectKey("org_001", "att_001");
const PLAINTEXT = new Uint8Array([1, 2, 3, 4, 5, 250, 251, 252]);

describe("attachment storage", () => {
  beforeEach(() => {
    initEncryption({ MASTER_ENCRYPTION_KEY: "0f".repeat(32) });
  });

  it("derives object keys from the organization and attachment id", () => {
    expect(buildAttachmentObjectKey("org_001", "att_001")).toBe("orgs/org_001/attachments/att_001");
  });

  it("stores the file encrypted so the bucket never holds plaintext", async () => {
    const bucket = new FakeBucket();

    await storeAttachmentBytes(KEY, PLAINTEXT, bucket);

    const stored = bucket.objects.get(KEY);
    expect(stored).toBeDefined();
    expect(Array.from(stored ?? [])).not.toEqual(Array.from(PLAINTEXT));
    expect(stored?.[0]).toBe(1);
  });

  it("decrypts the stored object back to the original bytes", async () => {
    const bucket = new FakeBucket();
    await storeAttachmentBytes(KEY, PLAINTEXT, bucket);

    const loaded = await loadAttachmentBytes(KEY, bucket);

    expect(Array.from(loaded)).toEqual(Array.from(PLAINTEXT));
  });

  it("reports a missing object instead of returning empty bytes", async () => {
    const bucket = new FakeBucket();

    await expect(
      loadAttachmentBytes("orgs/org_001/attachments/missing", bucket),
    ).rejects.toMatchObject({ code: "OBJECT_MISSING" });
  });

  it("surfaces a write failure as a storage error", async () => {
    const bucket = new FakeBucket();
    bucket.failOnPut = true;

    await expect(storeAttachmentBytes(KEY, PLAINTEXT, bucket)).rejects.toBeInstanceOf(
      AttachmentStorageError,
    );
  });

  it("removes an object from the bucket", async () => {
    const bucket = new FakeBucket();
    await storeAttachmentBytes(KEY, PLAINTEXT, bucket);

    await removeAttachmentObject(KEY, bucket);

    expect(bucket.objects.has(KEY)).toBe(false);
  });

  it("surfaces a delete failure as a storage error", async () => {
    const bucket = new FakeBucket();
    bucket.failOnDelete = true;

    await expect(removeAttachmentObject(KEY, bucket)).rejects.toMatchObject({
      code: "WRITE_FAILED",
    });
  });

  it("fails with an actionable error when the binding is missing", () => {
    const previous = env.ATTACHMENTS;
    env.ATTACHMENTS = undefined;

    try {
      getAttachmentBucket();
      expect.unreachable("expected BINDING_MISSING");
    } catch (error) {
      expect((error as AttachmentStorageError).code).toBe("BINDING_MISSING");
    } finally {
      env.ATTACHMENTS = previous;
    }
  });

  it("returns the configured bucket binding", () => {
    const previous = env.ATTACHMENTS;
    const bucket = new FakeBucket();
    env.ATTACHMENTS = bucket as unknown as NonNullable<typeof env.ATTACHMENTS>;

    try {
      expect(getAttachmentBucket()).toBe(bucket);
    } finally {
      env.ATTACHMENTS = previous;
    }
  });

  it("fails with an actionable error when the binding is not a bucket", () => {
    const previous = env.ATTACHMENTS;
    env.ATTACHMENTS = {} as unknown as NonNullable<typeof env.ATTACHMENTS>;

    try {
      getAttachmentBucket();
      expect.unreachable("expected BINDING_MISSING");
    } catch (error) {
      expect((error as AttachmentStorageError).code).toBe("BINDING_MISSING");
    } finally {
      env.ATTACHMENTS = previous;
    }
  });
});
