"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Card, Badge, Alert, LoadingState, Select, Table } from "@/components/ui";
import {
  getUsageLedger,
  getCurrentUsage,
  getSubscription,
  listOrganizations,
  listPlans,
} from "@/actions";
import { formatCostMicros, formatFullDate } from "@/lib/format";
import { selectCurrentOrganization } from "@/lib/current-organization";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface Plan extends Record<string, unknown> {
  id: string;
  name: string;
}

interface UsageEntry extends Record<string, unknown> {
  id: string;
  periodStart: string;
  periodEnd: string;
  emailsSent: number;
  totalCostMicros: string;
  planIncludedVolume: number;
}

interface Subscription extends Record<string, unknown> {
  planId: string;
  includedVolume: number;
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
}

interface CurrentUsage extends Record<string, unknown> {
  periodStart: string;
  periodEnd: string;
  emailsSent: number;
  totalCostMicros: string;
  planIncludedVolume: number;
}

export default function UsagePage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [currentUsage, setCurrentUsage] = useState<CurrentUsage | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [orgData, plansData] = await Promise.all([
          listOrganizations() as Promise<Organization[]>,
          listPlans() as unknown as Promise<Plan[]>,
        ]);
        if (!active) return;
        setOrgs(orgData);
        setPlans(plansData);
        if (orgData.length > 0) setSelectedOrg(orgData[0] ?? null);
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
    const fetchData = async () => {
      try {
        setLoading(true);
        const [usageData, currentData, subData] = await Promise.all([
          getUsageLedger({ organizationId: selectedOrg.id }) as Promise<UsageEntry[]>,
          getCurrentUsage({ organizationId: selectedOrg.id }) as Promise<CurrentUsage | null>,
          getSubscription({ organizationId: selectedOrg.id }) as Promise<Subscription | null>,
        ]);
        if (!active) return;
        setUsage(usageData);
        setCurrentUsage(currentData);
        setSubscription(subData);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchData();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const planName = subscription
    ? (plans.find((plan) => plan.id === subscription.planId)?.name ?? "Free")
    : "Free";

  const remainingEmails = Math.max(
    (currentUsage?.planIncludedVolume ?? 0) - (currentUsage?.emailsSent ?? 0),
    0,
  );

  const historyColumns = [
    {
      key: "periodStart",
      label: "Period",
      render: (value: unknown, row: UsageEntry) => (
        <span className="font-medium">
          {value ? formatFullDate(String(value)) : "-"} —{" "}
          {row.periodEnd ? formatFullDate(row.periodEnd) : "-"}
          {currentUsage?.periodStart === row.periodStart && (
            <Badge color="indigo" className="ml-2">
              Current
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: "emailsSent",
      label: "Emails Sent",
      render: (value: unknown) => (typeof value === "number" ? value.toLocaleString() : "-"),
    },
    {
      key: "totalCostMicros",
      label: "Est. cost",
      render: (value: unknown) => formatCostMicros(value as string | null),
    },
    {
      key: "planIncludedVolume",
      label: "Included Volume",
      render: (value: unknown) => (typeof value === "number" ? value.toLocaleString() : "-"),
    },
  ];

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Usage & Billing</h1>
        <p className="text-sm text-gray-500 mt-1">Monitor your email usage and subscription.</p>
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

      {orgs.length === 0 && !error && (
        <Alert variant="info">
          You are not a member of any organization yet.{" "}
          <Link href="/dashboard/organizations" prefetch={false} className="font-medium underline">
            Create one
          </Link>{" "}
          to start tracking usage.
        </Alert>
      )}

      {subscription && (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-4">Current Plan</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-sm text-gray-500">Plan</p>
              <p className="text-lg font-bold text-gray-900">{planName}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Included Volume</p>
              <p className="text-lg font-bold text-gray-900">
                {subscription.includedVolume?.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Status</p>
              <Badge color={subscription.status === "active" ? "green" : "yellow"} dot>
                {subscription.status}
              </Badge>
            </div>
            <div>
              <p className="text-sm text-gray-500">Period</p>
              <p className="text-sm text-gray-900">
                {subscription.currentPeriodStart
                  ? formatFullDate(subscription.currentPeriodStart)
                  : "-"}
                {" — "}
                {subscription.currentPeriodEnd
                  ? formatFullDate(subscription.currentPeriodEnd)
                  : "-"}
              </p>
            </div>
          </div>
        </Card>
      )}

      <Card className="p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">This Month</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <p className="text-sm text-gray-500">Emails Sent</p>
            <p className="text-2xl font-bold text-gray-900">
              {currentUsage ? (currentUsage.emailsSent ?? 0).toLocaleString() : "0"}
            </p>
          </div>
          <div>
            <p
              className="text-sm text-gray-500"
              title="Estimated provider cost — not a provider invoice"
            >
              Est. Cost
            </p>
            <p className="text-2xl font-bold text-gray-900">
              {formatCostMicros(currentUsage?.totalCostMicros, 4)}
            </p>
          </div>
          <div>
            <p
              className="text-sm text-gray-500"
              title="Emails left in your plan's included monthly volume — sending pauses at the limit"
            >
              Remaining
            </p>
            <p className="text-2xl font-bold text-gray-900">
              {currentUsage ? remainingEmails.toLocaleString() : "-"}
            </p>
          </div>
          <div>
            <p className="text-sm text-gray-500">Included Volume</p>
            <p className="text-2xl font-bold text-gray-900">
              {currentUsage ? (currentUsage.planIncludedVolume ?? 0).toLocaleString() : "0"}
            </p>
          </div>
        </div>
        <p className="text-xs text-gray-500 mt-4">
          {currentUsage
            ? `Billing period: ${currentUsage.periodStart ? formatFullDate(currentUsage.periodStart) : "-"} — ${currentUsage.periodEnd ? formatFullDate(currentUsage.periodEnd) : "-"} (UTC)`
            : "No usage recorded yet this month. Send an email to start tracking."}
        </p>
      </Card>

      <Card>
        <Card.Header>
          <h2 className="text-base font-semibold text-gray-900">Usage History</h2>
        </Card.Header>
        <Card.Body>
          <Table columns={historyColumns} data={usage} emptyMessage="No usage data yet." />
        </Card.Body>
      </Card>
    </div>
  );
}
