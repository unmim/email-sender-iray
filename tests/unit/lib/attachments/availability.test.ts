import { describe, it, expect, beforeEach } from "vitest";

import { env } from "cloudflare:workers";
import {
  ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE,
  isAttachmentStorageAvailable,
} from "@/lib/attachments/availability";
import type { AttachmentBucket } from "@/lib/attachments/storage";

const FAKE_BUCKET: AttachmentBucket = {
  put: async () => undefined,
  get: async () => null,
  delete: async () => undefined,
};

describe("isAttachmentStorageAvailable", () => {
  beforeEach(() => {
    env.ATTACHMENTS = undefined;
  });

  it("reports the store as unavailable when the binding is missing", () => {
    expect(isAttachmentStorageAvailable()).toBe(false);
  });

  it("reports the store as available when the binding is present", () => {
    env.ATTACHMENTS = FAKE_BUCKET as unknown as NonNullable<typeof env.ATTACHMENTS>;

    expect(isAttachmentStorageAvailable()).toBe(true);
  });

  it("reports the store as unavailable when the binding cannot store objects", () => {
    env.ATTACHMENTS = {} as unknown as NonNullable<typeof env.ATTACHMENTS>;

    expect(isAttachmentStorageAvailable()).toBe(false);
  });

  it("explains that the rest of the application still works", () => {
    expect(ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE).toContain("not available");
    expect(ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE).toContain("work normally");
  });
});
