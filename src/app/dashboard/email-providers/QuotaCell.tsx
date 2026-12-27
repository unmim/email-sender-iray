import type { ProviderQuotaUsage } from "./display";

interface QuotaCellProps {
  usage: ProviderQuotaUsage | undefined;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  failed: boolean;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function limitLabel(used: number, limit: number | null, period: string): string {
  return limit === null
    ? `${formatCount(used)} ${period}`
    : `${formatCount(used)} / ${formatCount(limit)} ${period}`;
}

function reachedLimit(used: number, limit: number | null): boolean {
  return limit !== null && used >= limit;
}

export function QuotaCell({ usage, dailyLimit, monthlyLimit, failed }: QuotaCellProps) {
  if (failed) {
    return (
      <span className="text-xs text-amber-600" title="Send-limit usage could not be loaded">
        unknown
      </span>
    );
  }

  if (dailyLimit === null && monthlyLimit === null) {
    return <span className="text-xs text-gray-400">unlimited</span>;
  }

  const dayUsed = usage?.dayUsed ?? 0;
  const monthUsed = usage?.monthUsed ?? 0;

  return (
    <div className="space-y-0.5 text-xs text-gray-600">
      <div
        className={reachedLimit(dayUsed, dailyLimit) ? "font-medium text-red-600" : undefined}
        title="Emails sent through this connection in the current UTC day"
      >
        {limitLabel(dayUsed, dailyLimit, "today")}
      </div>
      <div
        className={reachedLimit(monthUsed, monthlyLimit) ? "font-medium text-red-600" : undefined}
        title="Emails sent through this connection in the current UTC month"
      >
        {limitLabel(monthUsed, monthlyLimit, "this month")}
      </div>
    </div>
  );
}
