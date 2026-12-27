import type { SerializedEmailSchedule } from "@/actions";

export interface OrganizationRow extends Record<string, unknown> {
  id: string;
  name: string;
  role: string;
}

export interface ScheduleRow extends SerializedEmailSchedule, Record<string, unknown> {}

export type ScheduleBadgeTone = "green" | "yellow" | "gray" | "red";

export const STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
  { value: "error", label: "Stopped" },
];

const STATUS_BADGE_TONES: Record<string, ScheduleBadgeTone> = {
  active: "green",
  paused: "yellow",
  completed: "gray",
  error: "red",
};

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  completed: "Completed",
  error: "Stopped",
};

export function badgeToneForStatus(status: string): ScheduleBadgeTone {
  return STATUS_BADGE_TONES[status] ?? "gray";
}

export function humanizeStatus(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function formatRunCount(runCount: number, maxRuns: number | null): string {
  return maxRuns === null ? String(runCount) : `${runCount} / ${maxRuns}`;
}

export function describeLastRun(
  lastRunAt: string | null,
  lastRunStatus: string | null,
  lastRunError: string | null,
): { label: string; tone: ScheduleBadgeTone; error: string | null } {
  if (!lastRunAt) return { label: "Never run", tone: "gray", error: null };
  if (lastRunStatus === "failed") return { label: "Failed", tone: "red", error: lastRunError };
  if (lastRunStatus === "skipped") return { label: "Skipped", tone: "yellow", error: lastRunError };
  return { label: "Sent", tone: "green", error: lastRunError };
}

const EXECUTION_STATUS_TONES: Record<string, ScheduleBadgeTone> = {
  generating: "gray",
  pending_approval: "yellow",
  approved: "green",
  sent: "green",
  rejected: "gray",
  failed: "red",
  skipped: "gray",
  pending_reconciliation: "yellow",
};

const EXECUTION_STATUS_LABELS: Record<string, string> = {
  generating: "Generating",
  pending_approval: "Awaiting approval",
  approved: "Approved",
  sent: "Sent",
  rejected: "Rejected",
  failed: "Failed",
  skipped: "Skipped",
  pending_reconciliation: "Needs review",
};

export function badgeToneForExecution(status: string): ScheduleBadgeTone {
  return EXECUTION_STATUS_TONES[status] ?? "gray";
}

export function humanizeExecutionStatus(status: string): string {
  return EXECUTION_STATUS_LABELS[status] ?? status;
}
