"use server";

import { getDb } from "@/lib/db/db";
import { organizations } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { createEmailMessageInternal } from "@/lib/services/db";
import { processMessage } from "@/lib/send-engine";
import { checkRateLimit } from "@/lib/rate-limit";
import { renderEmailContent, resolveEmailTemplate } from "@/lib/email-content";
import type { RenderedEmailContent } from "@/lib/email-content";
import { sanitizeEmailHtml } from "@/lib/html-sanitize";
import { eq } from "drizzle-orm";
import { DomainError, PlanLimitError } from "@/domain/errors";
import {
  createOneTimeSchedule,
  resolveScheduleProviderId,
} from "@/lib/scheduling/create-one-time-schedule";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 50;
const MAX_BODY_BYTES = 1_000_000;

interface SendDashboardEmailInput {
  organizationId: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  tag?: string;
  emailProviderId?: string;
  templateId?: string;
  scheduledAt?: string;
}

export interface DashboardSendResult {
  messageId: string;
  status: string;
  providerSlug?: string;
  providerMessageId?: string;
  latencyMs?: number;
  costMicros?: string;
  templateId: string;
  error?: string;
  failures?: Array<{
    provider: string;
    providerName: string;
    errorCode: string;
    errorMessage: string;
  }>;
}

export async function sendDashboardEmail({
  organizationId,
  fromAddress,
  toAddresses,
  subject,
  htmlBody,
  textBody,
  replyToAddress,
  tag,
  emailProviderId,
  templateId,
  scheduledAt,
}: SendDashboardEmailInput): Promise<DashboardSendResult> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!fromAddress || !EMAIL_REGEX.test(fromAddress)) {
    throw new ActionError("A valid fromAddress is required", "VALIDATION_ERROR", 400);
  }
  if (!toAddresses || !Array.isArray(toAddresses) || toAddresses.length === 0) {
    throw new ActionError("At least one recipient is required", "VALIDATION_ERROR", 400);
  }
  if (toAddresses.length > MAX_RECIPIENTS) {
    throw new ActionError(`Too many recipients (max ${MAX_RECIPIENTS})`, "VALIDATION_ERROR", 400);
  }
  for (const recipient of toAddresses) {
    if (typeof recipient !== "string" || !EMAIL_REGEX.test(recipient)) {
      throw new ActionError(
        `Invalid recipient email address: ${recipient}`,
        "VALIDATION_ERROR",
        400,
      );
    }
  }
  if (!subject || typeof subject !== "string") {
    throw new ActionError("A subject is required", "VALIDATION_ERROR", 400);
  }
  if (!htmlBody && !textBody) {
    throw new ActionError("Either htmlBody or textBody is required", "VALIDATION_ERROR", 400);
  }
  if (replyToAddress && !EMAIL_REGEX.test(replyToAddress)) {
    throw new ActionError("Invalid replyToAddress email address", "VALIDATION_ERROR", 400);
  }
  const requestSize = (htmlBody?.length ?? 0) + (textBody?.length ?? 0) + subject.length;
  if (requestSize > MAX_BODY_BYTES) {
    throw new ActionError("Message body too large (max 1MB)", "VALIDATION_ERROR", 413);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError(
      "Only owners and admins can send emails from the dashboard",
      "FORBIDDEN",
      403,
    );
  }

  const rateLimit = await checkRateLimit(`ui-send:${organizationId}`);
  if (!rateLimit.allowed) {
    throw new ActionError(
      `Rate limit exceeded (${rateLimit.limit} sends per minute)`,
      "RATE_LIMITED",
      429,
    );
  }

  let forceProviderId: string | undefined;
  if (!scheduledAt && emailProviderId) {
    try {
      forceProviderId = await resolveScheduleProviderId(db, organizationId, emailProviderId);
    } catch (error) {
      throw toDashboardError(error);
    }
  }

  const template = await resolveEmailTemplate(db, organizationId, templateId);

  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  const vars = {
    content: "",
    name: membership.user.name ?? "",
    email: fromAddress,
    company: org?.name ?? "",
  };

  let rendered: RenderedEmailContent;
  try {
    const cleanBodyHtml = htmlBody ? sanitizeEmailHtml(htmlBody) : undefined;
    rendered = renderEmailContent(template, cleanBodyHtml, textBody, vars);
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Cannot render template",
      "VALIDATION_ERROR",
      400,
    );
  }
  rendered = { ...rendered, htmlBody: sanitizeEmailHtml(rendered.htmlBody) };

  if (scheduledAt) {
    try {
      const { message } = await createOneTimeSchedule({
        organizationId,
        fromAddress,
        toAddresses,
        subject,
        htmlBody: rendered.htmlBody,
        textBody: rendered.textBody ?? undefined,
        replyToAddress: replyToAddress || undefined,
        tag: tag || undefined,
        emailProviderId,
        scheduledAt,
      });

      await recordAudit({
        organizationId,
        actorUserId: membership.userId,
        action: "message.sent",
        targetType: "email_message",
        targetId: message.id,
        metadata: {
          status: "scheduled",
          providerSlug: null,
          recipientCount: toAddresses.length,
          templateId: rendered.templateId,
        },
      });

      return serialize({
        messageId: message.id,
        status: "scheduled",
        templateId: rendered.templateId,
      });
    } catch (error) {
      throw toDashboardError(error);
    }
  }

  const message = await createEmailMessageInternal({
    organizationId,
    fromAddress,
    toAddresses,
    subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody ?? undefined,
    replyToAddress: replyToAddress || undefined,
    tag: tag || undefined,
    isTest: false,
    emailProviderId: forceProviderId,
  });

  const result = await processMessage(message.id, forceProviderId ? { forceProviderId } : {});

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "message.sent",
    targetType: "email_message",
    targetId: message.id,
    metadata: {
      status: result.status,
      providerSlug: result.providerSlug ?? null,
      recipientCount: toAddresses.length,
      templateId: rendered.templateId,
    },
  });

  const sendResult: DashboardSendResult = {
    messageId: message.id,
    status: result.status,
    templateId: rendered.templateId,
  };
  if (result.providerSlug !== undefined) sendResult.providerSlug = result.providerSlug;
  if (result.providerMessageId !== undefined) {
    sendResult.providerMessageId = result.providerMessageId;
  }
  if (result.latencyMs !== undefined) sendResult.latencyMs = result.latencyMs;
  if (result.costMicros !== undefined) sendResult.costMicros = result.costMicros;
  if (result.error !== undefined && result.error !== null) {
    sendResult.error = result.error;
  }
  if (result.failures !== undefined && result.failures.length > 0) {
    sendResult.failures = result.failures.map((failure) => ({
      provider: failure.providerSlug,
      providerName: failure.providerName,
      errorCode: failure.errorCode,
      errorMessage: failure.errorMessage,
    }));
  }

  return serialize(sendResult);
}

function toDashboardError(error: unknown): ActionError {
  if (error instanceof ActionError) return error;
  if (error instanceof PlanLimitError) {
    return new ActionError(error.message, error.code, error.statusCode, error.limitKey);
  }
  if (error instanceof DomainError) {
    return new ActionError(error.message, error.code, error.statusCode);
  }
  throw error;
}
