"use server";

import { getDb } from "@/lib/db/db";
import { apiKeys, emailMessages } from "@/lib/db/schema";
import type { EmailMessage } from "@/lib/db/schema";
import { ActionError, serialize, parseJson, verifyOrgMembership } from "../_lib";
import { eq, and } from "drizzle-orm";

interface CreateEmailMessageInput {
  organizationId: string;
  apiKeyId?: string;
  idempotencyKey?: string;
  fromAddress: string;
  toAddresses: string[];
  subject?: string;
  tag?: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  metadata?: Record<string, unknown>;
}

export async function createEmailMessage({
  organizationId,
  apiKeyId,
  idempotencyKey,
  fromAddress,
  toAddresses,
  subject,
  tag,
  htmlBody,
  textBody,
  replyToAddress,
  metadata,
}: CreateEmailMessageInput): Promise<
  Omit<EmailMessage, "toAddresses" | "metadata"> & {
    toAddresses: string[];
    metadata: Record<string, unknown>;
  }
> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!fromAddress) {
    throw new ActionError("fromAddress is required", "VALIDATION_ERROR", 400);
  }
  if (!toAddresses || !Array.isArray(toAddresses) || toAddresses.length === 0) {
    throw new ActionError("toAddresses must be a non-empty array", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  if (apiKeyId) {
    const [key] = await db
      .select({ organizationId: apiKeys.organizationId })
      .from(apiKeys)
      .where(eq(apiKeys.id, apiKeyId))
      .limit(1);
    if (!key || key.organizationId !== organizationId) {
      throw new ActionError("API key not found", "NOT_FOUND", 404);
    }
  }

  // Check idempotency — if a message with this key already exists, return it
  if (idempotencyKey) {
    const [existing] = await db
      .select()
      .from(emailMessages)
      .where(
        and(
          eq(emailMessages.organizationId, organizationId),
          eq(emailMessages.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existing) {
      return serialize({
        ...existing,
        toAddresses: parseJson(existing.toAddresses, [] as string[]),
        metadata: parseJson(existing.metadata, {} as Record<string, unknown>),
      });
    }
  }

  const [result] = await db
    .insert(emailMessages)
    .values({
      organizationId,
      apiKeyId: apiKeyId || null,
      idempotencyKey: idempotencyKey || null,
      fromAddress,
      replyToAddress: replyToAddress || null,
      toAddresses: JSON.stringify(toAddresses),
      subject: subject || null,
      htmlBody: htmlBody || null,
      textBody: textBody || null,
      tag: tag || null,
      metadata: JSON.stringify(metadata || {}),
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create email message", "INTERNAL_ERROR", 500);
  }

  return serialize({
    ...result,
    toAddresses: parseJson(result.toAddresses, [] as string[]),
    metadata: parseJson(result.metadata, {} as Record<string, unknown>),
  });
}
