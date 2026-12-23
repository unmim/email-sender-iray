"use server";

import { getDb } from "@/lib/db/db";
import { sendAttempts, emailMessages, emailProviders } from "@/lib/db/schema";
import type { SendAttempt } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound } from "../_lib";
import { and, eq, asc } from "drizzle-orm";

interface ListSendAttemptsInput {
  emailMessageId: string;
  limit?: number;
  offset?: number;
}

export type SerializedSendAttempt = SendAttempt & {
  providerName: string | null;
};

export async function listSendAttempts({
  emailMessageId,
  limit = 50,
  offset = 0,
}: ListSendAttemptsInput): Promise<SerializedSendAttempt[]> {
  const db = getDb();
  if (!emailMessageId) {
    throw new ActionError("emailMessageId is required", "VALIDATION_ERROR", 400);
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

  const results = await db
    .select({
      id: sendAttempts.id,
      emailMessageId: sendAttempts.emailMessageId,
      emailProviderId: sendAttempts.emailProviderId,
      providerName: emailProviders.displayName,
      attemptNumber: sendAttempts.attemptNumber,
      status: sendAttempts.status,
      providerMessageId: sendAttempts.providerMessageId,
      errorCode: sendAttempts.errorCode,
      errorMessage: sendAttempts.errorMessage,
      latencyMs: sendAttempts.latencyMs,
      costMicros: sendAttempts.costMicros,
      createdAt: sendAttempts.createdAt,
    })
    .from(sendAttempts)
    .leftJoin(
      emailProviders,
      and(
        eq(sendAttempts.emailProviderId, emailProviders.id),
        eq(emailProviders.organizationId, msg.organizationId),
      ),
    )
    .where(eq(sendAttempts.emailMessageId, emailMessageId))
    .orderBy(asc(sendAttempts.attemptNumber))
    .limit(limit)
    .offset(offset);

  return serialize(results);
}
