import { profileAttachments } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { DomainError } from "@/domain/errors";
import { toAttachmentDomainError } from "@/lib/attachments/error-mapping";
import { bytesToBase64 } from "@/lib/attachments/encoding";
import {
  MAX_ATTACHMENTS_PER_REQUEST,
  MAX_ATTACHMENT_BYTES_PER_REQUEST,
} from "@/lib/attachments/config";
import {
  parseAttachmentProviderAllowlist,
  partitionAttachmentsForProvider,
} from "@/lib/attachments/policy";
import { loadAttachmentBytes } from "@/lib/attachments/storage";
import type { AiImageAttachment } from "@/lib/attachments/types";
import type { D1Db } from "@/lib/db/d1-client";

export async function loadDraftAttachments(
  db: D1Db,
  organizationId: string,
  profileId: string,
  attachmentIds: string[],
): Promise<AiImageAttachment[]> {
  const ids = [...new Set(attachmentIds.filter((id) => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return [];

  if (ids.length > MAX_ATTACHMENTS_PER_REQUEST) {
    throw new DomainError(
      `At most ${MAX_ATTACHMENTS_PER_REQUEST} images can be attached to one AI request`,
      "VALIDATION_ERROR",
      400,
    );
  }

  const rows = await db
    .select()
    .from(profileAttachments)
    .where(
      and(
        eq(profileAttachments.organizationId, organizationId),
        eq(profileAttachments.profileId, profileId),
        inArray(profileAttachments.id, ids),
      ),
    );

  if (rows.length !== ids.length) {
    throw new DomainError("Attachment not found", "NOT_FOUND", 404);
  }

  const totalBytes = rows.reduce((sum, row) => sum + row.byteSize, 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES_PER_REQUEST) {
    throw new DomainError(
      "The selected images are too large to send in one AI request",
      "VALIDATION_ERROR",
      400,
    );
  }

  const attachments: AiImageAttachment[] = [];
  for (const row of rows) {
    let bytes: Uint8Array;
    try {
      bytes = await loadAttachmentBytes(row.storageKey);
    } catch (error: unknown) {
      const domainError = toAttachmentDomainError(error);
      if (domainError) throw domainError;
      throw error;
    }
    attachments.push({
      id: row.id,
      mimeType: row.mimeType,
      byteSize: row.byteSize,
      base64: bytesToBase64(bytes),
      allowedProviders: parseAttachmentProviderAllowlist(row.allowedProviders),
    });
  }
  return attachments;
}

export function assertDraftAttachmentConsent(
  attachments: readonly AiImageAttachment[],
  targets: readonly { provider: string; model: string }[],
): void {
  if (attachments.length === 0) return;
  const eligible = targets.some(
    (target) =>
      partitionAttachmentsForProvider(attachments, target.provider, target.model).allowed.length ===
      attachments.length,
  );
  if (!eligible) {
    throw new DomainError(
      "No configured AI provider is allowed to receive the selected attachments",
      "VALIDATION_ERROR",
      400,
    );
  }
}
