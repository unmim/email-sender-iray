import { DomainError, ValidationError } from "@/domain/errors";

export const MAX_API_REQUEST_BYTES = 1_000_000;

export async function parseJsonObject(request: Request): Promise<Record<string, unknown>> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_API_REQUEST_BYTES) {
    throw new DomainError("Request body too large (max 1MB)", "PAYLOAD_TOO_LARGE", 413);
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_API_REQUEST_BYTES) {
    throw new DomainError("Request body too large (max 1MB)", "PAYLOAD_TOO_LARGE", 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("Invalid JSON body");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ValidationError("Invalid JSON body");
  }

  return parsed as Record<string, unknown>;
}

export function rejectUnknownFields(
  body: Record<string, unknown>,
  allowedFields: readonly string[],
): void {
  const unknownFields = Object.keys(body).filter((field) => !allowedFields.includes(field));
  if (unknownFields.length > 0) {
    throw new ValidationError(`Unsupported field: ${unknownFields[0]}`);
  }
}
