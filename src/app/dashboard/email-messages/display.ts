export interface OrganizationRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface EmailMessageRow extends Record<string, unknown> {
  id: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  tag: string | null;
  status: string;
  attemptCount: number;
  isTest: boolean;
  totalCostMicros: string;
  createdAt: string;
  scheduledAt: string | null;
  completedAt: string | null;
}

export interface SendAttemptRow extends Record<string, unknown> {
  id: string;
  attemptNumber: number;
  status: string;
  providerName: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  costMicros: string | null;
  createdAt: string;
}

export interface ProviderEventRow extends Record<string, unknown> {
  id: string;
  eventType: string;
  occurredAt: string;
  rawPayload: string | null;
}

export type BadgeTone = "yellow" | "blue" | "green" | "red" | "gray" | "indigo";

export const STATUS_BADGE_TONES: Record<string, Exclude<BadgeTone, "indigo">> = {
  queued: "yellow",
  scheduled: "yellow",
  sending: "blue",
  delivered: "green",
  bounced: "red",
  failed: "red",
  all_providers_failed: "red",
  pending_reconciliation: "yellow",
};

export const ATTEMPT_BADGE_TONES: Record<string, "green" | "red" | "gray"> = {
  success: "green",
  failed: "red",
  timeout: "red",
};

export const EVENT_BADGE_TONES: Record<string, Exclude<BadgeTone, "indigo">> = {
  delivered: "green",
  opened: "blue",
  clicked: "blue",
  bounced: "red",
  complained: "red",
  unsubscribed: "yellow",
};

export const STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "queued", label: "Queued" },
  { value: "sending", label: "Sending" },
  { value: "delivered", label: "Delivered" },
  { value: "bounced", label: "Bounced" },
  { value: "failed", label: "Failed" },
];

export function badgeToneForStatus(status: string): Exclude<BadgeTone, "indigo"> {
  return STATUS_BADGE_TONES[status] ?? "gray";
}

export function humanizeStatus(status: string): string {
  return status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export const STUCK_SENDING_HOURS = 1;
export const STALE_PENDING_RECONCILIATION_DAYS = 7;

const STUCK_SENDING_CUTOFF_MS = STUCK_SENDING_HOURS * 60 * 60 * 1000;
const STALE_PENDING_CUTOFF_MS = STALE_PENDING_RECONCILIATION_DAYS * 24 * 60 * 60 * 1000;

/**
 * A "sending" row is stale when no completion arrived for over an hour —
 * a live send always finishes within the engine's 25s deadline, so this can
 * only be claim-crash evidence. Surfaced for operators; the nightly
 * reconciliation sweep reports the same rows.
 */
export function isStuckSending(
  row: Pick<EmailMessageRow, "status" | "createdAt" | "scheduledAt">,
  now: number = Date.now(),
): boolean {
  if (row.status !== "sending") return false;
  return rowAgeMs(row, now) > STUCK_SENDING_CUTOFF_MS;
}

/**
 * A "pending_reconciliation" row is stale when the framework has not
 * resolved it within 7 days — past that it needs an operator decision.
 */
export function isStalePendingReconciliation(
  row: Pick<EmailMessageRow, "status" | "createdAt" | "scheduledAt">,
  now: number = Date.now(),
): boolean {
  if (row.status !== "pending_reconciliation") return false;
  return rowAgeMs(row, now) > STALE_PENDING_CUTOFF_MS;
}

function rowAgeMs(row: Pick<EmailMessageRow, "createdAt" | "scheduledAt">, now: number): number {
  const startedMs = row.scheduledAt
    ? Math.max(new Date(row.createdAt).getTime(), new Date(row.scheduledAt).getTime())
    : new Date(row.createdAt).getTime();
  return now - startedMs;
}
