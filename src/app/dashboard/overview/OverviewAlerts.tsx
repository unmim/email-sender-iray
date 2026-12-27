import Link from "next/link";
import { Alert } from "@/components/ui";
import type { OrgStats, OverviewAlert } from "./types";

export function buildOverviewAlerts(stats: OrgStats | null): OverviewAlert[] {
  if (!stats) return [];

  const alerts: OverviewAlert[] = [];

  if (stats.pendingApprovals > 0) {
    alerts.push({
      title: `${stats.pendingApprovals} automation run${stats.pendingApprovals === 1 ? "" : "s"} awaiting approval`,
      body: "Generated emails are held until an admin reviews and approves them.",
      href: "/dashboard/schedules#automation-runs",
      cta: "Review runs",
    });
  }

  if (stats.failedMessages > 0) {
    alerts.push({
      title: `${stats.failedMessages} failed send${stats.failedMessages === 1 ? "" : "s"} in the last 30 days`,
      body: "Open Delivery History to see the error and which provider was attempted.",
      href: "/dashboard/email-messages",
      cta: "Open Delivery History",
    });
  }

  if (stats.emailProviders === 0) {
    alerts.push({
      title: "No email provider connected",
      body: "Connect at least one provider before sending. Sends are rejected until a provider exists.",
      href: "/dashboard/email-providers",
      cta: "Connect a provider",
    });
  }

  if (stats.apiKeys === 0) {
    alerts.push({
      title: "No API key yet",
      body: "Create an API key to send from your application through the REST API.",
      href: "/dashboard/api-keys",
      cta: "Create an API key",
    });
  }

  return alerts;
}

interface OverviewAlertsProps {
  alerts: OverviewAlert[];
}

export function OverviewAlerts({ alerts }: OverviewAlertsProps) {
  if (alerts.length === 0) return null;

  return (
    <div className="space-y-3">
      {alerts.map((alert) => (
        <Alert key={alert.title} variant="warning" title={alert.title}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p>{alert.body}</p>
            <Link href={alert.href} prefetch={false} className="shrink-0 font-medium underline">
              {alert.cta}
            </Link>
          </div>
        </Alert>
      ))}
    </div>
  );
}
