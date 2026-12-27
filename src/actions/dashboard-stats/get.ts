"use server";

import { getDb } from "@/lib/db/db";
import {
  emailMessages,
  emailProviders,
  emailSchedules,
  emailScheduleExecutions,
  apiKeys,
  suppressions,
} from "@/lib/db/schema";
import { ActionError, parseJson, serialize, verifyOrgMembership } from "../_lib";
import { getCurrentUsage } from "../usage-ledger/current";
import { count, desc, eq, and, inArray, isNull, gte } from "drizzle-orm";

const RECENT_MESSAGE_LIMIT = 5;
const FAILED_WINDOW_DAYS = 30;

interface GetDashboardStatsInput {
  organizationId: string;
}

interface RecentMessage {
  id: string;
  subject: string | null;
  toAddresses: string[];
  status: string;
  createdAt: string;
}

interface OrgDashboardStats {
  emailMessages: number;
  emailProviders: number;
  apiKeys: number;
  suppressions: number;
  activeSchedules: number;
  pendingScheduledMessages: number;
  failedMessages: number;
  pendingApprovals: number;
  recentMessages: RecentMessage[];
  usage: {
    emailsSent: number;
    totalCostMicros: string;
  } | null;
}

export async function getOrgDashboardStats({
  organizationId,
}: GetDashboardStatsInput): Promise<OrgDashboardStats> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const failedSince = new Date(Date.now() - FAILED_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [
    messagesCount,
    providersCount,
    keysCount,
    suppressionsCount,
    activeSchedulesCount,
    pendingScheduledCount,
    failedCount,
    pendingApprovalsCount,
    recentMessages,
    usage,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(emailMessages)
      .where(eq(emailMessages.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(emailProviders)
      .where(eq(emailProviders.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(apiKeys)
      .where(and(eq(apiKeys.organizationId, organizationId), isNull(apiKeys.revokedAt))),
    db
      .select({ value: count() })
      .from(suppressions)
      .where(eq(suppressions.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(emailSchedules)
      .where(
        and(eq(emailSchedules.organizationId, organizationId), eq(emailSchedules.status, "active")),
      ),
    db
      .select({ value: count() })
      .from(emailMessages)
      .where(
        and(
          eq(emailMessages.organizationId, organizationId),
          eq(emailMessages.status, "scheduled"),
        ),
      ),
    db
      .select({ value: count() })
      .from(emailMessages)
      .where(
        and(
          eq(emailMessages.organizationId, organizationId),
          inArray(emailMessages.status, ["failed", "all_providers_failed"]),
          gte(emailMessages.createdAt, failedSince),
        ),
      ),
    db
      .select({ value: count() })
      .from(emailScheduleExecutions)
      .where(
        and(
          eq(emailScheduleExecutions.organizationId, organizationId),
          eq(emailScheduleExecutions.status, "pending_approval"),
        ),
      ),
    db
      .select({
        id: emailMessages.id,
        subject: emailMessages.subject,
        toAddresses: emailMessages.toAddresses,
        status: emailMessages.status,
        createdAt: emailMessages.createdAt,
      })
      .from(emailMessages)
      .where(eq(emailMessages.organizationId, organizationId))
      .orderBy(desc(emailMessages.createdAt))
      .limit(RECENT_MESSAGE_LIMIT),
    getCurrentUsage({ organizationId }),
  ]);

  return serialize({
    emailMessages: messagesCount[0]?.value ?? 0,
    emailProviders: providersCount[0]?.value ?? 0,
    apiKeys: keysCount[0]?.value ?? 0,
    suppressions: suppressionsCount[0]?.value ?? 0,
    activeSchedules: activeSchedulesCount[0]?.value ?? 0,
    pendingScheduledMessages: pendingScheduledCount[0]?.value ?? 0,
    failedMessages: failedCount[0]?.value ?? 0,
    pendingApprovals: pendingApprovalsCount[0]?.value ?? 0,
    recentMessages: recentMessages.map((message) => ({
      ...message,
      toAddresses: parseJson(message.toAddresses, [] as string[]),
    })),
    usage: usage
      ? {
          emailsSent: usage.emailsSent,
          totalCostMicros: usage.totalCostMicros,
        }
      : null,
  });
}
