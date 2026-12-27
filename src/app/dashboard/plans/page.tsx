"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Card,
  Badge,
  Alert,
  LoadingState,
  Button,
  Select,
  ConfirmDialog,
  useToast,
} from "@/components/ui";
import {
  listPlans,
  getSubscription,
  getPlanEntitlement,
  listOrganizations,
  startCheckout,
  cancelSubscriptionAtPeriodEnd,
} from "@/actions";
import { useAuth } from "@/components/auth/SessionProvider";
import { NoOrganizationNotice } from "@/components/dashboard/NoOrganizationNotice";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { formatFullDate } from "@/lib/format";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface Plan extends Record<string, unknown> {
  id: string;
  slug: string;
  name: string;
  priceMicros: string;
  includedVolume: number;
  features: Record<string, boolean>;
}

interface Subscription extends Record<string, unknown> {
  planId: string;
  includedVolume: number;
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
}

interface PlanEntitlement extends Record<string, unknown> {
  source: "subscription" | "manual_grant" | "free";
  planSlug: string;
  planName: string;
  includedVolume: number;
  grantEndsAt: string | null;
  subscriptionStatus: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
}

const SELF_SERVE_PLANS = ["starter", "pro", "enterprise"];

export default function PlansPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [entitlement, setEntitlement] = useState<PlanEntitlement | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [busyPlanSlug, setBusyPlanSlug] = useState<string | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);
  const isPlatformAdmin = (user?.role ?? "").split(",").some((role) => role.trim() === "admin");

  const refreshSubscription = useCallback(async (organizationId: string) => {
    const [subData, entitlementData] = await Promise.all([
      getSubscription({ organizationId }) as Promise<Subscription | null>,
      getPlanEntitlement({ organizationId }) as Promise<PlanEntitlement>,
    ]);
    setSubscription(subData);
    setEntitlement(entitlementData);
  }, []);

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
    const fetchData = async () => {
      try {
        setLoading(true);
        const plansData = (await listPlans()) as unknown as Plan[];
        setPlans(plansData);
        if (selectedOrg) {
          await refreshSubscription(selectedOrg.id);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [selectedOrg, refreshSubscription]);

  const handleSubscribe = async (planSlug: string) => {
    if (!selectedOrg) return;
    setError("");
    setNotice("");
    setBusyPlanSlug(planSlug);
    try {
      const result = await startCheckout({
        organizationId: selectedOrg.id,
        planSlug,
      });
      if (result.mode === "checkout") {
        window.location.assign(result.checkoutUrl);
        return;
      }
      setNotice("Plan change requested — your subscription will update once Paddle confirms it.");
      toast.showToast("Plan change requested.");
      await refreshSubscription(selectedOrg.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setBusyPlanSlug(null);
    }
  };

  const handleCancel = async () => {
    if (!selectedOrg) return;
    setError("");
    setNotice("");
    setCancelling(true);
    try {
      await cancelSubscriptionAtPeriodEnd({ organizationId: selectedOrg.id });
      setShowCancelConfirm(false);
      setNotice("Cancellation scheduled at period end. Your plan stays active until then.");
      toast.showToast("Cancellation scheduled.");
      await refreshSubscription(selectedOrg.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setCancelling(false);
    }
  };

  const formatPrice = (micros: string): string => {
    const dollars = parseInt(micros || "0") / 1000000;
    if (dollars === 0) return "Free";
    return `$${dollars.toFixed(2)}/mo`;
  };

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Plans</h1>
        <p className="text-sm text-gray-500 mt-1">
          View available pricing plans, subscribe, upgrade, or cancel.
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

      {!loading && orgs.length === 0 && <NoOrganizationNotice />}

      {error && <Alert variant="error">{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}

      {entitlement && (
        <Card className="p-6">
          <h3 className="text-base font-semibold text-gray-900 mb-3">Current Plan</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-sm text-gray-500">Plan</p>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-bold text-gray-900">{entitlement.planName}</p>
                {entitlement.source === "manual_grant" && (
                  <Badge color="indigo">granted manually (beta)</Badge>
                )}
              </div>
            </div>
            <div>
              <p className="text-sm text-gray-500">Status</p>
              {subscription ? (
                <Badge color={subscription.status === "active" ? "green" : "yellow"} dot>
                  {subscription.status}
                </Badge>
              ) : (
                <Badge color="gray">
                  {entitlement.source === "manual_grant" ? "manual" : "free"}
                </Badge>
              )}
            </div>
            <div>
              <p className="text-sm text-gray-500">Included Volume</p>
              <p className="text-lg font-bold text-gray-900">
                {entitlement.includedVolume?.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Period</p>
              <p className="text-sm text-gray-900">
                {subscription?.currentPeriodStart
                  ? `${formatFullDate(subscription.currentPeriodStart)} — ${
                      subscription.currentPeriodEnd
                        ? formatFullDate(subscription.currentPeriodEnd)
                        : "-"
                    }`
                  : entitlement.grantEndsAt
                    ? `Until ${formatFullDate(entitlement.grantEndsAt)}`
                    : "-"}
              </p>
            </div>
          </div>
          {subscription &&
            (subscription.status === "active" || subscription.status === "past_due") && (
              <div className="mt-4">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={cancelling || !isAdmin}
                  title={isAdmin ? undefined : ADMIN_ONLY_HINT}
                  onClick={() => setShowCancelConfirm(true)}
                >
                  Cancel at period end
                </Button>
              </div>
            )}
        </Card>
      )}

      {isPlatformAdmin && (
        <div className="space-y-1 text-sm text-gray-500">
          <p>
            <Link
              href="/dashboard/admin/plan-grants"
              className="text-[var(--color-accent)] hover:underline"
            >
              Manage manual plan grants
            </Link>{" "}
            — issue a plan entitlement to a beta tester (never charged).
          </p>
          <p>
            <Link
              href="/dashboard/admin/password-resets"
              className="text-[var(--color-accent)] hover:underline"
            >
              Issue a password recovery link
            </Link>{" "}
            — help a user who cannot reset their password by email during the beta.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {plans.map((plan) => {
          const isCurrent = entitlement?.planSlug === plan.slug;
          const isSelfServe = SELF_SERVE_PLANS.includes(plan.slug as string);
          const isCurrentActive =
            subscription &&
            subscription.planId === plan.id &&
            (subscription.status === "active" || subscription.status === "past_due");
          return (
            <Card
              key={plan.id}
              className={`p-6 ${isCurrent ? "ring-2 ring-[var(--color-accent)]" : ""}`}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-gray-900">{plan.name}</h3>
                {isCurrent && <Badge color="indigo">Current</Badge>}
              </div>
              <p className="text-3xl font-bold text-gray-900 mb-4">
                {formatPrice(plan.priceMicros)}
              </p>
              <div className="space-y-2 text-sm text-gray-600">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-check text-green-500 text-xs" />
                  <span>{plan.includedVolume?.toLocaleString()} emails/month included</span>
                </div>
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-check text-green-500 text-xs" />
                  <span>Sending pauses at the included volume — no overage charges</span>
                </div>
                {plan.features &&
                  Object.entries(plan.features).map(
                    ([key, val]) =>
                      val && (
                        <div key={key} className="flex items-center gap-2">
                          <i className="fa-solid fa-check text-green-500 text-xs" />
                          <span className="capitalize">
                            {key.replace(/([A-Z])/g, " $1").toLowerCase()}
                          </span>
                        </div>
                      ),
                  )}
              </div>
              <div className="mt-5">
                {isSelfServe && !isCurrentActive && (
                  <Button
                    className="w-full"
                    loading={busyPlanSlug === plan.slug}
                    disabled={busyPlanSlug !== null || cancelling || !isAdmin}
                    title={isAdmin ? undefined : ADMIN_ONLY_HINT}
                    onClick={() => handleSubscribe(plan.slug as string)}
                  >
                    {subscription ? "Switch to this plan" : "Subscribe"}
                  </Button>
                )}
                {isSelfServe && isCurrentActive && (
                  <p className="text-center text-xs text-gray-500">You are on this plan</p>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {plans.length === 0 && !loading && (
        <Card className="p-12 text-center">
          <i className="fa-solid fa-tag text-3xl text-gray-300 mb-3" aria-hidden="true" />
          <p className="text-sm text-gray-500">No plans available yet.</p>
        </Card>
      )}

      <ConfirmDialog
        open={showCancelConfirm}
        title="Cancel subscription?"
        message="Your subscription will stay active until the end of the current billing period, then the organization falls back to the Free plan. Sending stops at the plan's included email volume until the next billing period."
        confirmLabel="Cancel subscription"
        cancelLabel="Keep plan"
        loading={cancelling}
        onConfirm={handleCancel}
        onClose={() => setShowCancelConfirm(false)}
      />
    </div>
  );
}
