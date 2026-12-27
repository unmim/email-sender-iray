"use client";

import { useState, useEffect, useCallback, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Input,
  LoadingState,
  Select,
  Table,
  useToast,
} from "@/components/ui";
import {
  grantPlan,
  listOrganizationsForPlanGrants,
  listPlanGrants,
  revokePlanGrant,
} from "@/actions/plan-grants";
import { listPlans } from "@/actions";
import { useAuth } from "@/components/auth/SessionProvider";
import { GRANTABLE_PLAN_SLUGS } from "@/lib/plans-data";
import { formatFullDate } from "@/lib/format";

interface GrantableOrganization {
  id: string;
  name: string;
  slug: string;
}

interface PlanOption {
  id: string;
  slug: string;
  name: string;
}

interface PlanGrant extends Record<string, unknown> {
  id: string;
  organizationId: string;
  organizationName: string;
  planId: string;
  planSlug: string;
  planName: string;
  reason: string | null;
  startsAt: string;
  endsAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface GrantStatus {
  label: string;
  color: "green" | "yellow" | "gray";
}

function grantStatus(grant: PlanGrant): GrantStatus {
  if (grant.revokedAt) return { label: "Revoked", color: "gray" };
  if (grant.endsAt && new Date(grant.endsAt).getTime() <= Date.now()) {
    return { label: "Expired", color: "yellow" };
  }
  return { label: "Active", color: "green" };
}

export default function PlanGrantsAdminPage() {
  const { user } = useAuth();
  const isPlatformAdmin = (user?.role ?? "").split(",").some((role) => role.trim() === "admin");

  const [organizations, setOrganizations] = useState<GrantableOrganization[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [selectedPlanSlug, setSelectedPlanSlug] = useState<string>("starter");
  const [endsAt, setEndsAt] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [grants, setGrants] = useState<PlanGrant[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [pendingRevoke, setPendingRevoke] = useState<PlanGrant | null>(null);
  const [revoking, setRevoking] = useState<boolean>(false);

  const toast = useToast();

  const loadGrants = useCallback(async (organizationId: string) => {
    if (!organizationId) {
      setGrants([]);
      return;
    }
    const data = (await listPlanGrants({ organizationId })) as unknown as PlanGrant[];
    setGrants(data);
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [orgData, planData] = await Promise.all([
          listOrganizationsForPlanGrants(),
          listPlans(),
        ]);
        if (!active) return;
        const orgs = orgData as unknown as GrantableOrganization[];
        setOrganizations(orgs);
        setPlans(
          (planData as unknown as PlanOption[]).filter((plan) =>
            (GRANTABLE_PLAN_SLUGS as readonly string[]).includes(plan.slug),
          ),
        );
        if (orgs.length > 0) setSelectedOrgId(orgs[0]?.id ?? "");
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
    let active = true;
    const fetchGrants = async () => {
      if (!selectedOrgId) return;
      try {
        setLoading(true);
        await loadGrants(selectedOrgId);
        if (!active) return;
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchGrants();
  }, [selectedOrgId, loadGrants]);

  const handleGrant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedOrgId) return;
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const result = await grantPlan({
        organizationId: selectedOrgId,
        planSlug: selectedPlanSlug,
        endsAt: endsAt.trim() ? endsAt.trim() : null,
        reason: reason.trim() ? reason.trim() : null,
      });
      setNotice(
        `${result.planName} granted to ${result.organizationName}. No payment was taken — manual grants are never charged.`,
      );
      toast.showToast("Plan granted.");
      setEndsAt("");
      setReason("");
      await loadGrants(selectedOrgId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (!pendingRevoke) return;
    setError("");
    setNotice("");
    setRevoking(true);
    try {
      await revokePlanGrant({ grantId: pendingRevoke.id });
      setPendingRevoke(null);
      setNotice("Grant revoked. The organization falls back to its paid plan, or Free.");
      toast.showToast("Grant revoked.");
      await loadGrants(selectedOrgId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setRevoking(false);
    }
  };

  if (!isPlatformAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Manual plan grants</h1>
          <p className="text-sm text-gray-500 mt-1">
            Platform administration — issuing plan entitlements to beta testers.
          </p>
        </div>
        <Alert variant="error">
          This page is restricted to platform administrators. Sign in with an administrator account
          to manage manual plan grants.
        </Alert>
      </div>
    );
  }

  if (loading && organizations.length === 0) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Manual plan grants</h1>
        <p className="text-sm text-gray-500 mt-1">
          Issue a plan entitlement to a beta tester. Manual grants carry no Paddle subscription and
          are never charged — they only change the feature limits the organization gets.
        </p>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}

      <Card className="p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">Grant a plan</h2>
        <form onSubmit={handleGrant} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select
            label="Organization"
            value={selectedOrgId}
            onChange={(e) => setSelectedOrgId(e.target.value)}
          >
            {organizations.length === 0 && <option value="">No organizations found</option>}
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </Select>

          <Select
            label="Plan"
            value={selectedPlanSlug}
            onChange={(e) => setSelectedPlanSlug(e.target.value)}
          >
            {plans.map((plan) => (
              <option key={plan.id} value={plan.slug}>
                {plan.name}
              </option>
            ))}
          </Select>

          <Input
            label="Ends on (optional)"
            type="date"
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
            hint="YYYY-MM-DD. Leave empty for a grant that never expires."
          />

          <Input
            label="Reason (optional)"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Beta tester #3 — Q4 evaluation"
          />

          <div className="md:col-span-2">
            <Button type="submit" loading={submitting} disabled={!selectedOrgId || submitting}>
              Grant plan
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <div className="p-6 pb-0">
          <h2 className="text-base font-semibold text-gray-900">Grants</h2>
          <p className="text-sm text-gray-500 mt-1">
            A paid Paddle subscription always wins over a manual grant. The grant is kept and
            resumes if the subscription lapses.
          </p>
        </div>
        <Table<PlanGrant>
          columns={[
            { key: "planName", label: "Plan" },
            {
              key: "status",
              label: "Status",
              render: (_value, row) => {
                const status = grantStatus(row);
                return <Badge color={status.color}>{status.label}</Badge>;
              },
            },
            {
              key: "startsAt",
              label: "Starts",
              render: (value) => formatFullDate(String(value)),
            },
            {
              key: "endsAt",
              label: "Ends",
              render: (value) => (value ? formatFullDate(String(value)) : "Never"),
            },
            {
              key: "reason",
              label: "Reason",
              render: (value) => (value ? String(value) : "-"),
            },
            {
              key: "createdAt",
              label: "Granted",
              render: (value) => formatFullDate(String(value)),
            },
            {
              key: "actions",
              label: "",
              render: (_value, row) =>
                row.revokedAt ? null : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingRevoke(row)}
                    disabled={revoking}
                  >
                    Revoke
                  </Button>
                ),
            },
          ]}
          data={grants}
          emptyMessage="No manual grants for this organization."
        />
      </Card>

      <ConfirmDialog
        open={pendingRevoke !== null}
        title="Revoke this grant?"
        message="The organization immediately loses the granted plan limits. If it has no paid Paddle subscription it falls back to the Free tier."
        confirmLabel="Revoke grant"
        cancelLabel="Keep grant"
        loading={revoking}
        onConfirm={handleRevoke}
        onClose={() => setPendingRevoke(null)}
      />
    </div>
  );
}
