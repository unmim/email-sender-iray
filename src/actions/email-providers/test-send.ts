"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin } from "../_lib";
import { eq } from "drizzle-orm";
import { createEmailMessageInternal } from "@/lib/services/db";
import { processMessage } from "@/lib/send-engine";

interface SendProviderTestEmailInput {
  organizationId: string;
  emailProviderId: string;
  fromAddress: string;
  toAddress: string;
}

export interface TestSendResult {
  messageId: string;
  status: string;
  providerMessageId?: string;
  latencyMs?: number;
  error?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendProviderTestEmail({
  organizationId,
  emailProviderId,
  fromAddress,
  toAddress,
}: SendProviderTestEmailInput): Promise<TestSendResult> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!emailProviderId) {
    throw new ActionError("emailProviderId is required", "VALIDATION_ERROR", 400);
  }
  if (!fromAddress || !EMAIL_REGEX.test(fromAddress)) {
    throw new ActionError("A valid fromAddress is required", "VALIDATION_ERROR", 400);
  }
  if (!toAddress || !EMAIL_REGEX.test(toAddress)) {
    throw new ActionError("A valid toAddress is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can send test emails", "FORBIDDEN", 403);
  }

  const [provider] = await db
    .select({ id: emailProviders.id, organizationId: emailProviders.organizationId })
    .from(emailProviders)
    .where(eq(emailProviders.id, emailProviderId))
    .limit(1);

  if (!provider || provider.organizationId !== organizationId) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  const message = await createEmailMessageInternal({
    organizationId,
    fromAddress,
    toAddresses: [toAddress],
    subject: "ESIray Test Email",
    htmlBody:
      "<h1>ESIray Test Email</h1><p>This is a test email sent from the ESIray dashboard. If you received this, your provider connection works.</p>",
    textBody:
      "ESIray Test Email - This is a test email sent from the ESIray dashboard. If you received this, your provider connection works.",
    tag: "test",
    isTest: true,
  });

  const result = await processMessage(message.id, {
    forceProviderId: emailProviderId,
  });

  const testResult: TestSendResult = {
    messageId: message.id,
    status: result.status,
  };

  if (result.providerMessageId !== undefined) {
    testResult.providerMessageId = result.providerMessageId;
  }
  if (result.latencyMs !== undefined) {
    testResult.latencyMs = result.latencyMs;
  }
  if (result.error !== null && result.error !== undefined) {
    testResult.error = result.error;
  }

  return serialize(testResult);
}
