import { ActionError } from "./errors";
import { toAttachmentDomainError } from "@/lib/attachments/error-mapping";

export function toAttachmentActionError(error: unknown): ActionError | null {
  const domainError = toAttachmentDomainError(error);
  if (!domainError) return null;
  return new ActionError(domainError.message, domainError.code, domainError.statusCode);
}
