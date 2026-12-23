"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Alert, LoadingState, Select } from "@/components/ui";
import { listOrganizations, getOrgDashboardStats } from "@/actions";
import { formatCostMicros } from "@/lib/format";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { buildOverviewAlerts, OverviewAlerts } from "./overview/OverviewAlerts";
import { OverviewJourneys } from "./overview/OverviewJourneys";
import { OverviewMetrics } from "./overview/OverviewMetrics";
import { RecentActivityCard } from "./overview/RecentActivityCard";
import type { Organization, OrgStats } from "./overview/types";

export default function DashboardPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [stats, setStats] = useState<OrgStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const data = (await listOrganizations()) as Organization[];
        if (!active) return;
        setOrgs(data);
        if (data.length > 0) setSelectedOrg(data[0] ?? null);
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedOrg) return;
    let active = true;
    const fetchStats = async () => {
      try {
        setLoading(true);
        const data = (await getOrgDashboardStats({
          organizationId: selectedOrg.id,
        })) as OrgStats;
        if (!active) return;
        setStats(data);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchStats();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const alerts = buildOverviewAlerts(stats);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Overview</h1>
        <p className="mt-1 text-sm text-gray-500">
          Sending, scheduled work, and usage for this organization.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
        <p className="text-xs text-amber-800">
          ESIray is in beta — expect rough edges. Found a problem?{" "}
          <Link
            href="/contact"
            prefetch={false}
            className="font-medium underline hover:text-amber-900"
          >
            Report it here
          </Link>
          .
        </p>
      </div>

      {orgs.length > 1 && (
        <Select
          fullWidth={false}
          aria-label="Organization"
          value={selectedOrg?.id || ""}
          onChange={(e) => setSelectedOrg(selectCurrentOrganization(orgs, e.target.value))}
        >
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      {orgs.length === 0 && !error ? (
        <Alert variant="info">
          Welcome to ESIray. Start by{" "}
          <Link href="/dashboard/organizations" prefetch={false} className="font-medium underline">
            creating an organization
          </Link>
          , then connect a provider and compose your first email.
        </Alert>
      ) : (
        <>
          {loading && !stats ? (
            <LoadingState />
          ) : (
            <>
              <OverviewMetrics stats={stats} />
              <OverviewAlerts alerts={alerts} />
              {stats?.usage && (
                <p className="text-sm text-gray-500">
                  Estimated provider cost this month (not a provider invoice):{" "}
                  <span className="font-medium text-gray-900">
                    {formatCostMicros(stats.usage.totalCostMicros, 4)}
                  </span>
                </p>
              )}
            </>
          )}
        </>
      )}

      <OverviewJourneys />

      <RecentActivityCard messages={stats?.recentMessages ?? []} />
    </div>
  );
}
