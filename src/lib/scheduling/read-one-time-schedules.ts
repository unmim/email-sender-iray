import { getDb } from "@/lib/db/db";
import type { D1Db } from "@/lib/db/d1-client";
import { emailMessages } from "@/lib/db/schema";
import type { MessageStatus } from "@/lib/db/schema";
import { and, asc, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { serializeOneTimeSchedule } from "./serialize";
import type { OneTimeSchedule } from "./serialize";

export interface ListOneTimeSchedulesOptions {
  status?: MessageStatus;
  scheduledAfter?: string;
  scheduledBefore?: string;
  limit: number;
  offset: number;
}

export interface ListOneTimeSchedulesResult {
  schedules: OneTimeSchedule[];
  pagination: {
    limit: number;
    offset: number;
    count: number;
    hasMore: boolean;
  };
}

export async function listOneTimeSchedules(
  organizationId: string,
  options: ListOneTimeSchedulesOptions,
  injectedDb?: D1Db,
): Promise<ListOneTimeSchedulesResult> {
  const db = injectedDb ?? getDb();
  const conditions = [
    eq(emailMessages.organizationId, organizationId),
    isNotNull(emailMessages.scheduledAt),
    isNull(emailMessages.scheduleId),
  ];

  if (options.status) conditions.push(eq(emailMessages.status, options.status));
  if (options.scheduledAfter) {
    conditions.push(gte(emailMessages.scheduledAt, options.scheduledAfter));
  }
  if (options.scheduledBefore) {
    conditions.push(lte(emailMessages.scheduledAt, options.scheduledBefore));
  }

  const rows = await db
    .select()
    .from(emailMessages)
    .where(and(...conditions))
    .orderBy(asc(emailMessages.scheduledAt), asc(emailMessages.id))
    .limit(options.limit + 1)
    .offset(options.offset);

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;

  return {
    schedules: page.map(serializeOneTimeSchedule),
    pagination: {
      limit: options.limit,
      offset: options.offset,
      count: page.length,
      hasMore,
    },
  };
}

export async function getOneTimeSchedule(
  organizationId: string,
  scheduleId: string,
  injectedDb?: D1Db,
): Promise<OneTimeSchedule> {
  const db = injectedDb ?? getDb();
  const [schedule] = await db
    .select()
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.id, scheduleId),
        eq(emailMessages.organizationId, organizationId),
        isNotNull(emailMessages.scheduledAt),
        isNull(emailMessages.scheduleId),
      ),
    )
    .limit(1);

  if (!schedule) throw new NotFoundError("Scheduled email");
  return serializeOneTimeSchedule(schedule);
}

/**
 * Statuses a schedule can no longer leave. A schedule in one of these was
 * already delivered, failed or cancelled before the request arrived, so
 * cancelling it again is a validation error rather than a lost race.
 */
const TERMINAL_STATUSES = new Set<string>([
  "delivered",
  "bounced",
  "failed",
  "all_providers_failed",
  "cancelled",
]);

export async function cancelOneTimeSchedule(
  organizationId: string,
  scheduleId: string,
  injectedDb?: D1Db,
): Promise<OneTimeSchedule> {
  const db = injectedDb ?? getDb();
  const completedAt = new Date().toISOString();
  const [cancelled] = await db
    .update(emailMessages)
    .set({ status: "cancelled", completedAt })
    .where(
      and(
        eq(emailMessages.id, scheduleId),
        eq(emailMessages.organizationId, organizationId),
        eq(emailMessages.status, "scheduled"),
        isNotNull(emailMessages.scheduledAt),
        isNull(emailMessages.scheduleId),
      ),
    )
    .returning();

  if (cancelled) return serializeOneTimeSchedule(cancelled);

  const [current] = await db
    .select({ id: emailMessages.id, status: emailMessages.status })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.id, scheduleId),
        eq(emailMessages.organizationId, organizationId),
        isNotNull(emailMessages.scheduledAt),
        isNull(emailMessages.scheduleId),
      ),
    )
    .limit(1);

  if (!current) throw new NotFoundError("Scheduled email");
  if (TERMINAL_STATUSES.has(current.status)) {
    throw new ValidationError("Only scheduled emails can be cancelled");
  }
  throw new ConflictError("The scheduled email changed while cancellation was in progress");
}
