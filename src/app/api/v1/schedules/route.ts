import { NextResponse } from "next/server";
import { ValidationError } from "@/domain/errors";
import { authenticateApiRequest, apiErrorResponse, rateLimitResponse } from "@/lib/api/route";
import { parseJsonObject, rejectUnknownFields } from "@/lib/api/request";
import { MESSAGE_STATUS } from "@/lib/db/schema";
import type { MessageStatus } from "@/lib/db/schema";
import { parseScheduledInstant } from "@/lib/scheduled-at";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { listOneTimeSchedules } from "@/lib/scheduling/read-one-time-schedules";
import { serializeOneTimeSchedule } from "@/lib/scheduling/serialize";
import { recordApiAudit } from "@/lib/api/audit";

const ALLOWED_FIELDS = [
  "from",
  "to",
  "subject",
  "html",
  "text",
  "reply_to",
  "tag",
  "provider_id",
  "scheduled_at",
  "idempotency_key",
] as const;

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const verifiedKey = await authenticateApiRequest(request, ["schedules:write"]);
    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    const body = await parseJsonObject(request);
    rejectUnknownFields(body, ALLOWED_FIELDS);
    const input = parseScheduleRequest(body);

    const result = await createOneTimeSchedule({
      ...input,
      organizationId: verifiedKey.organizationId,
      apiKeyId: verifiedKey.apiKeyId,
    });
    const schedule = serializeOneTimeSchedule(result.message);

    if (!result.retry) {
      await recordApiAudit({
        organizationId: verifiedKey.organizationId,
        apiKeyId: verifiedKey.apiKeyId,
        action: "schedule.created",
        targetType: "email_message",
        targetId: schedule.id,
        metadata: {
          status: schedule.status,
          scheduled_at: schedule.scheduled_at,
          recipient_count: schedule.to.length,
          provider_id: schedule.provider_id,
        },
        ipAddress: request.headers.get("cf-connecting-ip"),
        userAgent: request.headers.get("user-agent"),
      });
    }

    return NextResponse.json(
      { schedule, retry: result.retry },
      { status: result.retry ? 200 : 201 },
    );
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/schedules");
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const verifiedKey = await authenticateApiRequest(request, ["schedules:read"]);
    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    const query = new URL(request.url).searchParams;
    const result = await listOneTimeSchedules(verifiedKey.organizationId, {
      status: parseStatus(query.get("status")),
      scheduledAfter: parseOptionalInstant(query.get("scheduled_after"), "scheduled_after"),
      scheduledBefore: parseOptionalInstant(query.get("scheduled_before"), "scheduled_before"),
      limit: parseInteger(query.get("limit"), "limit", 50, 1, 100),
      offset: parseInteger(query.get("offset"), "offset", 0, 0, 10_000),
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/schedules");
  }
}

function parseScheduleRequest(body: Record<string, unknown>): {
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  tag?: string;
  emailProviderId?: string;
  scheduledAt: string;
  idempotencyKey?: string;
} {
  const htmlBody = optionalString(body.html, "html", 1_000_000);
  const textBody = optionalString(body.text, "text", 1_000_000);
  if (!htmlBody && !textBody) {
    throw new ValidationError("Either 'html' or 'text' body is required");
  }

  return {
    fromAddress: requiredString(body.from, "from", 320),
    toAddresses: requiredStringArray(body.to, "to", 50, 320),
    subject: requiredString(body.subject, "subject", 500),
    htmlBody,
    textBody,
    replyToAddress: optionalString(body.reply_to, "reply_to", 320),
    tag: optionalString(body.tag, "tag", 100),
    emailProviderId: optionalString(body.provider_id, "provider_id", 200),
    scheduledAt: requiredString(body.scheduled_at, "scheduled_at", 100),
    idempotencyKey: optionalString(body.idempotency_key, "idempotency_key", 200),
  };
}

function requiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`Missing or invalid '${field}' field`);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`'${field}' exceeds the ${maxLength}-character limit`);
  }
  return value.trim();
}

function optionalString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ValidationError(`'${field}' must be a string`);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`'${field}' exceeds the ${maxLength}-character limit`);
  }
  return value;
}

function requiredStringArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxItemLength: number,
): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`Missing or invalid '${field}' field`);
  }
  if (value.length > maxItems) {
    throw new ValidationError(`'${field}' accepts at most ${maxItems} entries`);
  }
  return value.map((entry, index) => requiredString(entry, `${field}[${index}]`, maxItemLength));
}

function parseStatus(value: string | null): MessageStatus | undefined {
  if (value === null) return undefined;
  if (!MESSAGE_STATUS.includes(value as MessageStatus)) {
    throw new ValidationError(`Unsupported schedule status: ${value}`);
  }
  return value as MessageStatus;
}

function parseOptionalInstant(value: string | null, field: string): string | undefined {
  if (value === null) return undefined;
  const instant = parseScheduledInstant(value);
  if (!instant) {
    throw new ValidationError(`'${field}' must be an ISO 8601 instant with a timezone offset`);
  }
  return instant;
}

function parseInteger(
  value: string | null,
  field: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ValidationError(`'${field}' must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}
