import type { ProfileAttachment } from "@/lib/db/schema";
import { parseAttachmentProviderAllowlist } from "@/lib/attachments/policy";

export interface SerializedProfileAttachment {
  id: string;
  organizationId: string;
  profileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  allowedProviders: string[];
  createdAt: string;
  updatedAt: string;
}

export function serializeProfileAttachment(
  attachment: ProfileAttachment,
): SerializedProfileAttachment {
  return {
    id: attachment.id,
    organizationId: attachment.organizationId,
    profileId: attachment.profileId,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    byteSize: attachment.byteSize,
    width: attachment.width,
    height: attachment.height,
    allowedProviders: parseAttachmentProviderAllowlist(attachment.allowedProviders),
    createdAt: attachment.createdAt,
    updatedAt: attachment.updatedAt,
  };
}
