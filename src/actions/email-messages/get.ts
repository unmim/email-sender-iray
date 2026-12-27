"use server";

import { getDb } from "@/lib/db/db";
import { emailMessages } from "@/lib/db/schema";
import type { EmailMessage } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, and, desc, gte } from "drizzle-orm";
import { MessageStatus } from "@/lib/db/schema";
import { getLogRetentionCutoff } from "@/lib/plan-limits";

interface GetEmailMessageInput {
  id?: string;
  organizationId?: string;
}

export type SerializedEmailMessage = Omit<EmailMessage, "toAddresses" | "metadata"> & {
  toAddresses: string[];
  metadata: Record<string, unknown>;
  scheduleId: string | null;
};

export async function getEmailMessage({
  id,
  organizationId,
}: GetEmailMessageInput): Promise<SerializedEmailMessage | SerializedEmailMessage[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select({
        id: emailMessages.id,
        organizationId: emailMessages.organizationId,
        apiKeyId: emailMessages.apiKeyId,
        idempotencyKey: emailMessages.idempotencyKey,
        fromAddress: emailMessages.fromAddress,
        replyToAddress: emailMessages.replyToAddress,
        toAddresses: emailMessages.toAddresses,
        subject: emailMessages.subject,
        htmlBody: emailMessages.htmlBody,
        textBody: emailMessages.textBody,
        tag: emailMessages.tag,
        status: emailMessages.status,
        scheduledAt: emailMessages.scheduledAt,
        scheduleId: emailMessages.scheduleId,
        isTest: emailMessages.isTest,
        emailProviderId: emailMessages.emailProviderId,
        finalProviderId: emailMessages.finalProviderId,
        attemptCount: emailMessages.attemptCount,
        totalCostMicros: emailMessages.totalCostMicros,
        metadata: emailMessages.metadata,
        createdAt: emailMessages.createdAt,
        completedAt: emailMessages.completedAt,
      })
      .from(emailMessages)
      .where(eq(emailMessages.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Email message not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Email message");

    const retentionCutoff = await getLogRetentionCutoff(result.organizationId);
    if (retentionCutoff && result.createdAt < retentionCutoff) {
      throw new ActionError("Email message not found", "NOT_FOUND", 404);
    }

    return serialize({
      ...result,
      toAddresses: parseJson(result.toAddresses, [] as string[]),
      metadata: parseJson(result.metadata, {} as Record<string, unknown>),
    });
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const retentionCutoff = await getLogRetentionCutoff(organizationId);
  const conditions = [eq(emailMessages.organizationId, organizationId)];
  if (retentionCutoff) {
    conditions.push(gte(emailMessages.createdAt, retentionCutoff));
  }

  const results = await db
    .select({
      id: emailMessages.id,
      organizationId: emailMessages.organizationId,
      apiKeyId: emailMessages.apiKeyId,
      idempotencyKey: emailMessages.idempotencyKey,
      fromAddress: emailMessages.fromAddress,
      replyToAddress: emailMessages.replyToAddress,
      toAddresses: emailMessages.toAddresses,
      subject: emailMessages.subject,
      htmlBody: emailMessages.htmlBody,
      textBody: emailMessages.textBody,
      tag: emailMessages.tag,
      status: emailMessages.status,
      scheduledAt: emailMessages.scheduledAt,
      scheduleId: emailMessages.scheduleId,
      isTest: emailMessages.isTest,
      emailProviderId: emailMessages.emailProviderId,
      finalProviderId: emailMessages.finalProviderId,
      attemptCount: emailMessages.attemptCount,
      totalCostMicros: emailMessages.totalCostMicros,
      metadata: emailMessages.metadata,
      createdAt: emailMessages.createdAt,
      completedAt: emailMessages.completedAt,
    })
    .from(emailMessages)
    .where(and(...conditions))
    .orderBy(desc(emailMessages.createdAt))
    .limit(100);

  return serialize(
    results.map((r) => ({
      ...r,
      toAddresses: parseJson(r.toAddresses, [] as string[]),
      metadata: parseJson(r.metadata, {} as Record<string, unknown>),
    })),
  );
}

interface ListEmailMessagesInput {
  organizationId: string;
  status?: MessageStatus;
  tag?: string;
  limit?: number;
  offset?: number;
}

export async function listEmailMessages({
  organizationId,
  status,
  tag,
  limit = 50,
  offset = 0,
}: ListEmailMessagesInput): Promise<SerializedEmailMessage[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const retentionCutoff = await getLogRetentionCutoff(organizationId);

  const conditions = [eq(emailMessages.organizationId, organizationId)];
  if (status) conditions.push(eq(emailMessages.status, status));
  if (tag) conditions.push(eq(emailMessages.tag, tag));
  if (retentionCutoff) conditions.push(gte(emailMessages.createdAt, retentionCutoff));

  const results = await db
    .select({
      id: emailMessages.id,
      organizationId: emailMessages.organizationId,
      apiKeyId: emailMessages.apiKeyId,
      idempotencyKey: emailMessages.idempotencyKey,
      fromAddress: emailMessages.fromAddress,
      replyToAddress: emailMessages.replyToAddress,
      toAddresses: emailMessages.toAddresses,
      subject: emailMessages.subject,
      htmlBody: emailMessages.htmlBody,
      textBody: emailMessages.textBody,
      tag: emailMessages.tag,
      status: emailMessages.status,
      scheduledAt: emailMessages.scheduledAt,
      scheduleId: emailMessages.scheduleId,
      isTest: emailMessages.isTest,
      emailProviderId: emailMessages.emailProviderId,
      finalProviderId: emailMessages.finalProviderId,
      attemptCount: emailMessages.attemptCount,
      totalCostMicros: emailMessages.totalCostMicros,
      metadata: emailMessages.metadata,
      createdAt: emailMessages.createdAt,
      completedAt: emailMessages.completedAt,
    })
    .from(emailMessages)
    .where(and(...conditions))
    .orderBy(desc(emailMessages.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(
    results.map((r) => ({
      ...r,
      toAddresses: parseJson(r.toAddresses, [] as string[]),
      metadata: parseJson(r.metadata, {} as Record<string, unknown>),
    })),
  );
}
