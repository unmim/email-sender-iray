"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert, LoadingState } from "@/components/ui";
import { listOrganizations } from "@/actions";
import { isOrgAdmin } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import type { OrganizationRow } from "../display";
import { ComposeForm } from "./ComposeForm";

const SELECT_CLASSES =
  "rounded-lg border border-gray-300 bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:border-transparent";

export default function ComposeEmailPage() {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    const init = async () => {
      try {
        const data = (await listOrganizations()) as unknown as OrganizationRow[];
        setOrgs(data);
        if (data.length > 0) setSelectedOrg(data[0] ?? null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        setLoading(false);
      }
    };
    init();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Compose Email</h1>
          <p className="text-sm text-gray-500 mt-1">
            Send from the dashboard — same delivery engine, routing, tracking and billing as API
            sends.
          </p>
        </div>
        {orgs.length > 1 && (
          <div className="relative">
            <i
              className="fa-solid fa-building absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"
              aria-hidden="true"
            />
            <select
              value={selectedOrg?.id ?? ""}
              onChange={(e) => {
                const org = selectCurrentOrganization(orgs, e.target.value);
                setSelectedOrg(org);
              }}
              className={`${SELECT_CLASSES} min-w-[200px]`}
              aria-label="Organization"
            >
              {orgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {loading ? (
        <LoadingState className="py-16" />
      ) : !error && orgs.length === 0 ? (
        <Alert variant="info" title="No organizations yet">
          <Link href="/dashboard/organizations" className="underline">
            Create an organization
          </Link>{" "}
          first — then connect a provider, register a sending domain and compose your first email.
        </Alert>
      ) : (
        selectedOrg && (
          <ComposeForm
            key={selectedOrg.id}
            organizationId={selectedOrg.id}
            isAdmin={isOrgAdmin(selectedOrg.role)}
          />
        )
      )}
    </div>
  );
}
