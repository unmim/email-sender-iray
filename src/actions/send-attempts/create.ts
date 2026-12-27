"use server";

import { getDb } from "@/lib/db/db";
import { sendAttempts, emailMessages, emailProviders } from "@/lib/db/schema";
import type { SendAttempt } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound } from "../_lib";
import { eq } from "drizzle-orm";
import { AttemptStatus } from "@/lib/db/schema";

interface CreateSendAttemptInput {
  emailMessageId: string;
  emailProviderId: string;
  attemptNumber: number;
  status: AttemptStatus;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  latencyMs?: number;
  costMicros?: string;
}

export async function createSendAttempt({
  emailMessageId,
  emailProviderId,
  attemptNumber,
  status,
  providerMessageId,
  errorCode,
  errorMessage,
  latencyMs,
  costMicros,
}: CreateSendAttemptInput): Promise<SendAttempt> {
  const db = getDb();
  if (!emailMessageId) {
    throw new ActionError("emailMessageId is required", "VALIDATION_ERROR", 400);
  }
  if (!emailProviderId) {
    throw new ActionError("emailProviderId is required", "VALIDATION_ERROR", 400);
  }
  if (attemptNumber === undefined) {
    throw new ActionError("attemptNumber is required", "VALIDATION_ERROR", 400);
  }
  if (!status) {
    throw new ActionError("status is required", "VALIDATION_ERROR", 400);
  }

  const [msg] = await db
    .select({ organizationId: emailMessages.organizationId })
    .from(emailMessages)
    .where(eq(emailMessages.id, emailMessageId))
    .limit(1);

  if (!msg) {
    throw new ActionError("Email message not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(msg.organizationId, "Email message");

  const [provider] = await db
    .select({ organizationId: emailProviders.organizationId })
    .from(emailProviders)
    .where(eq(emailProviders.id, emailProviderId))
    .limit(1);

  if (!provider || provider.organizationId !== msg.organizationId) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  const [result] = await db
    .insert(sendAttempts)
    .values({
      emailMessageId,
      emailProviderId,
      attemptNumber,
      status,
      providerMessageId: providerMessageId || null,
      errorCode: errorCode || null,
      errorMessage: errorMessage || null,
      latencyMs: latencyMs || null,
      costMicros: costMicros || "0",
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create send attempt", "INTERNAL_ERROR", 500);
  }

  return serialize(result);
}
