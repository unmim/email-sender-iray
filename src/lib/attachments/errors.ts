/**
 * Attachment storage error type.
 *
 * It lives in its own module so both the storage layer and the action layer
 * can refer to the same class without importing the R2 I/O module (which
 * would pull the object store into every caller).
 */

export type AttachmentStorageErrorCode = "BINDING_MISSING" | "OBJECT_MISSING" | "WRITE_FAILED";

export class AttachmentStorageError extends Error {
  readonly code: AttachmentStorageErrorCode;

  constructor(code: AttachmentStorageErrorCode, message: string) {
    super(message);
    this.name = "AttachmentStorageError";
    this.code = code;
  }
}
