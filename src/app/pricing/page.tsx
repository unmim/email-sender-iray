import type { Metadata } from "next";
import Link from "next/link";
import PublicHeader from "@/components/layout/PublicHeader";
import { PLANS_SEED } from "@/lib/plans-data";
import {
  parsePricingFeatures,
  formatPlanPrice,
  formatIncludedVolume,
  formatLimitValue,
  formatSupportLevel,
} from "@/lib/pricing-display";

export const metadata: Metadata = {
  title: "Pricing — ESIray",
  description:
    "ESIray pricing: Free, Starter ($19/mo), Pro ($69/mo), and Enterprise (from $249/mo) plans with transparent email volume and limits.",
};

export default function PricingPage() {
  return (
    <div className="flex flex-1 flex-col">
      <PublicHeader />

      <main className="flex-1">
        <div className="mx-auto w-full max-w-7xl px-6 py-16">
          <div className="mx-auto max-w-2xl text-center">
            <h1 className="text-4xl font-bold text-gray-900">Pricing</h1>
            <p className="mt-4 text-lg text-gray-600">
              Simple monthly plans with included email volume, provider and AI orchestration, and
              per-plan scheduling limits. Every plan has a hard monthly email limit — sending pauses
              at the included volume and resumes at the start of the next billing period. There are
              no overage charges.
            </p>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
            {PLANS_SEED.map((plan) => {
              const features = parsePricingFeatures(plan.features);
              const isPopular = plan.slug === "pro";

              return (
                <div
                  key={plan.slug}
                  className={`relative flex flex-col rounded-xl border bg-white p-6 shadow-sm ${
                    isPopular
                      ? "border-[var(--color-accent)] ring-1 ring-[var(--color-accent)]"
                      : "border-gray-200"
                  }`}
                >
                  {isPopular && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[var(--color-accent)] px-3 py-0.5 text-xs font-medium text-white">
                      Most popular
                    </span>
                  )}

                  <h2 className="text-lg font-semibold text-gray-900">{plan.name}</h2>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="text-4xl font-bold text-gray-900">
                      {formatPlanPrice(plan.priceMicros, plan.slug)}
                    </span>
                    <span className="text-sm text-gray-500">/ month</span>
                  </div>

                  <p className="mt-2 text-sm text-gray-600">
                    {formatIncludedVolume(plan.includedVolume ?? 0)}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    Sending pauses at this volume — no overage charges
                  </p>

                  <ul className="mt-6 flex-1 space-y-2 text-sm text-gray-600">
                    <li className="flex justify-between gap-2">
                      <span>Team members</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxTeamMembers)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Connected providers</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxConnectedProviders)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Routing rules</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxRoutingRules)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Verified domains</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxVerifiedDomains)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Recipient profiles</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxRecipientProfiles)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>AI requests/day</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.aiRequestsPerDay)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Scheduled emails (pending)</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.maxPendingScheduledEmails)}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Schedule horizon</span>
                      <span className="font-medium text-gray-900">
                        {features.maxScheduleHorizonDays === -1
                          ? "Unlimited"
                          : `${features.maxScheduleHorizonDays} days`}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Log retention</span>
                      <span className="font-medium text-gray-900">
                        {formatLimitValue(features.logRetentionDays) === "Unlimited"
                          ? "Unlimited"
                          : `${formatLimitValue(features.logRetentionDays)} days`}
                      </span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Support</span>
                      <span className="font-medium text-gray-900">
                        {formatSupportLevel(features.support)}
                      </span>
                    </li>
                    {features.auditLogAccess && (
                      <li className="flex justify-between gap-2">
                        <span>Audit logs</span>
                        <span className="font-medium text-gray-900">Included</span>
                      </li>
                    )}
                  </ul>

                  <Link
                    href={plan.slug === "enterprise" ? "/contact" : "/signup"}
                    className={`mt-6 inline-block rounded-lg px-4 py-2.5 text-center text-sm font-medium transition-colors ${
                      isPopular
                        ? "bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-dark)]"
                        : "border border-gray-300 text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {plan.slug === "free"
                      ? "Start free"
                      : plan.slug === "enterprise"
                        ? "Contact sales"
                        : `Choose ${plan.name}`}
                  </Link>
                </div>
              );
            })}
          </div>

          <div className="mt-12 rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-600">
            <p>
              All plans include the REST API, AI drafting with a per-plan daily allowance, webhooks,
              suppressions, sending domain management, and multi-provider routing. Need a custom
              volume?{" "}
              <Link
                href="/contact"
                className="font-medium text-[var(--color-accent)] hover:underline"
              >
                Contact us
              </Link>{" "}
              or review our{" "}
              <Link
                href="/terms"
                className="font-medium text-[var(--color-accent)] hover:underline"
              >
                Terms of Service
              </Link>
              .
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
