import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { initEncryption } from "@/lib/encryption";
import {
  buildAttachmentObjectKey,
  getAttachmentBucket,
  loadAttachmentBytes,
  removeAttachmentObject,
  storeAttachmentBytes,
} from "@/lib/attachments/storage";
import { inspectImage } from "@/lib/attachments/image-inspect";
import { serializeAttachmentProviderAllowlist } from "@/lib/attachments/policy";
import { pngBytes } from "../helpers/images";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

let db: DrizzleD1Database<typeof schema>;

function bucket(): NonNullable<typeof env.ATTACHMENTS> {
  const binding = env.ATTACHMENTS;
  if (!binding) throw new Error("ATTACHMENTS binding is not configured");
  return binding;
}

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Attachment Org",
  slug: "attachment-org",
  createdAt: now,
  updatedAt: now,
};

const TEST_PROFILE = {
  id: crypto.randomUUID(),
  organizationId: TEST_ORG.id,
  name: "Acme Ops",
  purpose: null,
  preferences: null,
  tone: null,
  instructions: null,
  createdAt: now,
  updatedAt: now,
};

describe("Profile attachments (D1 + R2)", () => {
  beforeAll(async () => {
    db = getDb();
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM profile_attachments");
    await env.DB.exec("DELETE FROM recipient_profiles");
    await env.DB.exec("DELETE FROM organizations");
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.recipientProfiles).values(TEST_PROFILE);
  });

  it("stores the attachment bytes encrypted and reads them back unchanged", async () => {
    const attachmentId = crypto.randomUUID();
    const key = buildAttachmentObjectKey(TEST_ORG.id, attachmentId);
    const bytes = pngBytes(1200, 800);

    await storeAttachmentBytes(key, bytes);

    const raw = await bucket().get(key);
    expect(raw).not.toBeNull();
    const stored = new Uint8Array(await raw!.arrayBuffer());
    expect(stored[0]).toBe(1);
    expect(Array.from(stored)).not.toEqual(Array.from(bytes));

    const loaded = await loadAttachmentBytes(key);
    expect(Array.from(loaded)).toEqual(Array.from(bytes));
  });

  it("removes the object from the bucket", async () => {
    const attachmentId = crypto.randomUUID();
    const key = buildAttachmentObjectKey(TEST_ORG.id, attachmentId);
    await storeAttachmentBytes(key, pngBytes(10, 10));

    await removeAttachmentObject(key);

    await expect(bucket().get(key)).resolves.toBeNull();
  });

  it("keeps the metadata row and the object consistent across a delete", async () => {
    const attachmentId = crypto.randomUUID();
    const key = buildAttachmentObjectKey(TEST_ORG.id, attachmentId);
    await storeAttachmentBytes(key, pngBytes(10, 10));
    await db.insert(schema.profileAttachments).values({
      id: attachmentId,
      organizationId: TEST_ORG.id,
      profileId: TEST_PROFILE.id,
      fileName: "logo.png",
      mimeType: "image/png",
      byteSize: 24,
      width: 10,
      height: 10,
      storageKey: key,
      allowedProviders: serializeAttachmentProviderAllowlist(["openai"]),
      createdAt: now,
      updatedAt: now,
    });

    const [row] = await db
      .select()
      .from(schema.profileAttachments)
      .where(
        and(
          eq(schema.profileAttachments.organizationId, TEST_ORG.id),
          eq(schema.profileAttachments.profileId, TEST_PROFILE.id),
        ),
      )
      .limit(1);

    expect(row?.storageKey).toBe(key);
    expect(row?.allowedProviders).toBe('["openai"]');

    await db
      .delete(schema.profileAttachments)
      .where(eq(schema.profileAttachments.id, attachmentId));
    await removeAttachmentObject(key);

    await expect(
      db
        .select()
        .from(schema.profileAttachments)
        .where(eq(schema.profileAttachments.id, attachmentId))
        .limit(1),
    ).resolves.toEqual([]);
    await expect(bucket().get(key)).resolves.toBeNull();
  });

  it("removes the attachment rows when the profile is deleted", async () => {
    const attachmentId = crypto.randomUUID();
    await db.insert(schema.profileAttachments).values({
      id: attachmentId,
      organizationId: TEST_ORG.id,
      profileId: TEST_PROFILE.id,
      fileName: "logo.png",
      mimeType: "image/png",
      byteSize: 24,
      width: 10,
      height: 10,
      storageKey: buildAttachmentObjectKey(TEST_ORG.id, attachmentId),
      allowedProviders: serializeAttachmentProviderAllowlist(["openai"]),
      createdAt: now,
      updatedAt: now,
    });

    await db
      .delete(schema.recipientProfiles)
      .where(eq(schema.recipientProfiles.id, TEST_PROFILE.id));

    await expect(
      db
        .select()
        .from(schema.profileAttachments)
        .where(eq(schema.profileAttachments.id, attachmentId)),
    ).resolves.toEqual([]);
  });

  it("exposes the attachment bucket binding in the test environment", () => {
    expect(getAttachmentBucket()).toBeDefined();
  });

  it("inspects the stored fixture as a PNG with the expected dimensions", () => {
    expect(inspectImage(pngBytes(1200, 800))).toMatchObject({
      mimeType: "image/png",
      width: 1200,
      height: 800,
    });
  });
});
