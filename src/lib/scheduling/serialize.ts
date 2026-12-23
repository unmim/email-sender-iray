import type { EmailMessage, MessageStatus } from "@/lib/db/schema";
import { parseJson } from "@/lib/crypto";
import { estimatedCostUsdOrNull } from "@/lib/provider-cost";

export const API_SCHEDULE_METADATA_KEY = "__esiray_api_schedule";

interface StoredApiScheduleMetadata {
  version: 1;
  fingerprint: string;
  idempotencyKey: string | null;
}

export interface OneTimeSchedule {
  id: string;
  status: MessageStatus;
  from: string;
  to: string[];
  subject: string | null;
  html: string | null;
  text: string | null;
  reply_to: string | null;
  tag: string | null;
  scheduled_at: string;
  provider_id: string | null;
  final_provider_id: string | null;
  attempt_count: number;
  cost_usd: string | null;
  idempotency_key: string | null;
  created_at: string;
  completed_at: string | null;
}

export type ScheduleRow = Pick<
  EmailMessage,
  | "id"
  | "status"
  | "fromAddress"
  | "toAddresses"
  | "subject"
  | "htmlBody"
  | "textBody"
  | "replyToAddress"
  | "tag"
  | "scheduledAt"
  | "emailProviderId"
  | "finalProviderId"
  | "attemptCount"
  | "totalCostMicros"
  | "metadata"
  | "createdAt"
  | "completedAt"
>;

export function serializeOneTimeSchedule(row: ScheduleRow): OneTimeSchedule {
  return {
    id: row.id,
    status: row.status as MessageStatus,
    from: row.fromAddress,
    to: parseJson(row.toAddresses, [] as string[]),
    subject: row.subject,
    html: row.htmlBody,
    text: row.textBody,
    reply_to: row.replyToAddress,
    tag: row.tag,
    scheduled_at: row.scheduledAt ?? "",
    provider_id: row.emailProviderId,
    final_provider_id: row.finalProviderId,
    attempt_count: row.attemptCount,
    cost_usd: estimatedCostUsdOrNull(row.totalCostMicros || null),
    idempotency_key: readStoredMetadata(row.metadata)?.idempotencyKey ?? null,
    created_at: row.createdAt,
    completed_at: row.completedAt,
  };
}

export function buildScheduleMetadata(
  fingerprint: string,
  idempotencyKey: string | null,
): Record<string, unknown> {
  return {
    [API_SCHEDULE_METADATA_KEY]: {
      version: 1,
      fingerprint,
      idempotencyKey,
    } satisfies StoredApiScheduleMetadata,
  };
}

export function readStoredMetadata(
  rawMetadata: string | null | undefined,
): StoredApiScheduleMetadata | null {
  const metadata = parseJson(rawMetadata, {} as Record<string, unknown>);
  const stored = metadata[API_SCHEDULE_METADATA_KEY];
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;

  const candidate = stored as Partial<StoredApiScheduleMetadata>;
  if (candidate.version !== 1 || typeof candidate.fingerprint !== "string") return null;

  return {
    version: 1,
    fingerprint: candidate.fingerprint,
    idempotencyKey: typeof candidate.idempotencyKey === "string" ? candidate.idempotencyKey : null,
  };
}
