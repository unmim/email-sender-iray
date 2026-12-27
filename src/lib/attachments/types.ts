/**
 * Shared attachment types.
 *
 * Kept dependency-free so both the AI layer and the attachment storage layer
 * can depend on it without creating an import cycle.
 */

export interface AiImageAttachment {
  /** Database id of the attachment (audit-safe identifier, never the file name). */
  id: string;
  /** Detected MIME type (never the client-declared type). */
  mimeType: string;
  /** Raw byte size of the stored file. */
  byteSize: number;
  /** Base64-encoded file content. */
  base64: string;
  /** Providers the organization explicitly authorized to receive this file. */
  allowedProviders: string[];
}

export interface ProfileAttachmentRecord {
  id: string;
  organizationId: string;
  profileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  storageKey: string;
  allowedProviders: string[];
  createdAt: string;
  updatedAt: string;
}
