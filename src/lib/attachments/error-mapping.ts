import { AttachmentStorageError } from "@/lib/attachments/errors";
import { ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE } from "@/lib/attachments/availability";
import { DomainError } from "@/domain/errors";

export function toAttachmentDomainError(error: unknown): DomainError | null {
  if (!(error instanceof AttachmentStorageError)) return null;

  if (error.code === "BINDING_MISSING") {
    return new DomainError(ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE, "STORAGE_UNAVAILABLE", 503);
  }
  if (error.code === "OBJECT_MISSING") {
    return new DomainError(error.message, "NOT_FOUND", 404);
  }
  return new DomainError(error.message, "INTERNAL_ERROR", 500);
}
