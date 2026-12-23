import { formatEstimatedCost } from "@/lib/provider-cost";

export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString();
}

export function formatFullDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleString();
}

/**
 * Compact local date-time for table cells (no seconds, no year).
 */
export function formatShortDateTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Countdown to a future instant: "in 12m", "in 3h", "in 2d".
 * An instant in the past is "due now" — the caller decides whether that is
 * still pending or already processed.
 */
export function formatTimeUntil(isoDate: string, now: number = Date.now()): string {
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) return isoDate;

  const remainingMs = target - now;
  if (remainingMs <= 0) return "due now";

  const minutes = Math.ceil(remainingMs / 60_000);
  if (minutes < 60) return `in ${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours}h`;

  return `in ${Math.floor(hours / 24)}d`;
}

/**
 * Formats an estimated provider cost. The amount is micro-USD; the display
 * truncates (never rounds up) and a zero estimate renders as "Unknown" —
 * ESIray never presents an unknown price as "$0.00 free".
 */
export function formatCostMicros(micros: string | null | undefined, fractionDigits = 6): string {
  return formatEstimatedCost(micros, fractionDigits);
}
