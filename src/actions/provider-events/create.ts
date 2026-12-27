"use server";

import { getDb } from "@/lib/db/db";
import { providerEvents, emailMessages } from "@/lib/db/schema";
import type { ProviderEvent } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembershipOrNotFound } from "../_lib";
import { eq } from "drizzle-orm";
import { ProviderEventType } from "@/lib/db/schema";
import {
  buildProviderEventDedupeKey,
  normalizeRecipient,
} from "@/lib/webhooks/provider-event-identity";

interface CreateProviderEventInput {
  emailMessageId: string;
  sendAttemptId?: string;
  eventType: ProviderEventType;
  rawPayload?: string;
  occurredAt: string;
  recipient?: string;
  providerEventId?: string;
}

export async function createProviderEvent({
  emailMessageId,
  sendAttemptId,
  eventType,
  rawPayload,
  occurredAt,
  recipient,
  providerEventId,
}: CreateProviderEventInput): Promise<ProviderEvent> {
  const db = getDb();
  if (!emailMessageId) {
    throw new ActionError("emailMessageId is required", "VALIDATION_ERROR", 400);
  }
  if (!eventType) {
    throw new ActionError("eventType is required", "VALIDATION_ERROR", 400);
  }
  if (!occurredAt) {
    throw new ActionError("occurredAt is required", "VALIDATION_ERROR", 400);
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

  const normalizedRecipient = normalizeRecipient(recipient);
  const normalizedProviderEventId = (providerEventId ?? "").trim();
  const dedupeKey = buildProviderEventDedupeKey({
    attemptKey: sendAttemptId || emailMessageId,
    eventType,
    recipient: normalizedRecipient,
    providerEventId: normalizedProviderEventId,
    occurredAt,
  });

  const [result] = await db
    .insert(providerEvents)
    .values({
      emailMessageId,
      sendAttemptId: sendAttemptId || null,
      eventType,
      rawPayload: rawPayload || null,
      occurredAt,
      recipient: normalizedRecipient,
      providerEventId: normalizedProviderEventId,
      dedupeKey,
    })
    .onConflictDoNothing({ target: providerEvents.dedupeKey })
    .returning();

  if (!result) {
    throw new ActionError("Provider event already recorded", "CONFLICT", 409);
  }

  return serialize(result);
}
