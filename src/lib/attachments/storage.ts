/**
 * Attachment object storage (Phase FB).
 *
 * Files live in a Cloudflare R2 bucket bound as `ATTACHMENTS`. Objects are
 * **encrypted at rest** with the platform master key before they are written,
 * so a bucket read yields ciphertext, not customer images. The bucket is
 * private: nothing is ever served from an `r2.dev` domain, and every read
 * happens server-side immediately before a provider call.
 *
 * Object keys are fully server-derived — `orgs/<organizationId>/attachments/
 * <attachmentId>` — so no user-controlled string ever reaches the key space
 * and one organization can never address another organization's objects.
 */

import { env } from "cloudflare:workers";
import { decryptBytes, encryptBytes } from "@/lib/encryption";
import { AttachmentStorageError } from "./errors";

export interface AttachmentBucket {
  put(key: string, value: Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<void>;
}

/**
 * Reads the R2 binding. The bucket is optional so the app still boots in
 * environments where the binding has not been provisioned yet; every
 * attachment operation then fails with an explicit, actionable error.
 */
export function getAttachmentBucket(): AttachmentBucket {
  const bucket = env.ATTACHMENTS as AttachmentBucket | undefined;
  if (!bucket || typeof bucket.put !== "function" || typeof bucket.get !== "function") {
    throw new AttachmentStorageError(
      "BINDING_MISSING",
      "Attachment storage is not configured on this deployment",
    );
  }
  return bucket;
}

export function buildAttachmentObjectKey(organizationId: string, attachmentId: string): string {
  return `orgs/${organizationId}/attachments/${attachmentId}`;
}

export async function storeAttachmentBytes(
  key: string,
  bytes: Uint8Array,
  bucket: AttachmentBucket = getAttachmentBucket(),
): Promise<void> {
  const encrypted = await encryptBytes(bytes);
  try {
    await bucket.put(key, encrypted);
  } catch {
    throw new AttachmentStorageError("WRITE_FAILED", "The attachment could not be stored");
  }
}

export async function loadAttachmentBytes(
  key: string,
  bucket: AttachmentBucket = getAttachmentBucket(),
): Promise<Uint8Array> {
  const object = await bucket.get(key);
  if (!object) {
    throw new AttachmentStorageError(
      "OBJECT_MISSING",
      "The attachment file is no longer available",
    );
  }
  const buffer = await object.arrayBuffer();
  return decryptBytes(new Uint8Array(buffer));
}

export async function removeAttachmentObject(
  key: string,
  bucket: AttachmentBucket = getAttachmentBucket(),
): Promise<void> {
  try {
    await bucket.delete(key);
  } catch {
    throw new AttachmentStorageError("WRITE_FAILED", "The attachment could not be removed");
  }
}
