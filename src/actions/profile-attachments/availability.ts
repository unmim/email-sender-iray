"use server";

import { getAuthenticatedSession } from "../_lib";
import {
  ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE,
  isAttachmentStorageAvailable,
} from "@/lib/attachments/availability";

export interface AttachmentStorageAvailability {
  available: boolean;
  message: string;
}

/**
 * Reports whether this deployment can store recipient-profile images.
 *
 * The object store is provisioned per environment, so the dashboard asks
 * before offering the upload control instead of letting the user hit a
 * failed upload. The message travels with the answer because the client
 * cannot read the server-side capability module.
 */
export async function getAttachmentStorageAvailability(): Promise<AttachmentStorageAvailability> {
  await getAuthenticatedSession();
  const available = isAttachmentStorageAvailable();
  return {
    available,
    message: available
      ? "Image attachments are available."
      : ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE,
  };
}
