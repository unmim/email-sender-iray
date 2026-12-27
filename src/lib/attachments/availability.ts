import { env } from "cloudflare:workers";
import type { AttachmentBucket } from "./storage";

/**
 * Whether this deployment can store recipient-profile images.
 *
 * The object store (Cloudflare R2, bound as `ATTACHMENTS`) is an **optional**
 * capability: it is provisioned per environment, and a deployment without the
 * binding must still boot and serve every other feature. The binding itself is
 * the switch — there is no feature flag to keep in sync with it.
 *
 * Locally, Miniflare simulates the bucket from the binding in `wrangler.jsonc`,
 * so development and the workers test suite keep the full attachment feature.
 */
export function isAttachmentStorageAvailable(): boolean {
  const bucket = env.ATTACHMENTS as AttachmentBucket | undefined;
  return Boolean(bucket && typeof bucket.put === "function" && typeof bucket.get === "function");
}

export const ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE =
  "Image attachments are not available on this deployment — the object store is not configured. " +
  "Recipient profiles, AI drafting and everything else work normally.";
