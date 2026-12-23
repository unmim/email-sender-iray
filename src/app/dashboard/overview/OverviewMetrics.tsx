import { Card } from "@/components/ui";
import type { OrgStats } from "./types";

interface OverviewMetricsProps {
  stats: OrgStats | null;
}

function metricCards(stats: OrgStats | null) {
  return [
    {
      label: "Emails sent",
      value: (stats?.usage?.emailsSent ?? 0).toLocaleString(),
      hint: "This month",
      icon: "fa-paper-plane",
      color: "text-blue-500",
    },
    {
      label: "Scheduled sends",
      value: (stats?.pendingScheduledMessages ?? 0).toLocaleString(),
      hint: "One-time, pending",
      icon: "fa-calendar-clock",
      color: "text-indigo-500",
    },
    {
      label: "Active schedules",
      value: (stats?.activeSchedules ?? 0).toLocaleString(),
      hint: "Recurring",
      icon: "fa-clock",
      color: "text-green-500",
    },
    {
      label: "Failed sends",
      value: (stats?.failedMessages ?? 0).toLocaleString(),
      hint: "Last 30 days",
      icon: "fa-circle-exclamation",
      color: "text-red-500",
    },
  ];
}

export function OverviewMetrics({ stats }: OverviewMetricsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {metricCards(stats).map(({ label, value, hint, icon, color }) => (
        <Card key={label} className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">{label}</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
              <p className="mt-0.5 text-xs text-gray-500">{hint}</p>
            </div>
            <div className={`text-2xl ${color}`}>
              <i className={`fa-solid ${icon}`} aria-hidden="true" />
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
