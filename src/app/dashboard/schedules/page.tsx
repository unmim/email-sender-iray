"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, ConfirmDialog, LoadingState, useToast } from "@/components/ui";
import {
  deleteEmailSchedule,
  listEmailSchedules,
  listOrganizations,
  pauseEmailSchedule,
  resumeEmailSchedule,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { type OrganizationRow, type ScheduleRow, STATUS_FILTER_OPTIONS } from "./display";
import { AutomationRunsCard } from "./AutomationRunsCard";
import { ScheduleFormModal } from "./ScheduleFormModal";
import { ScheduleTable } from "./ScheduleTable";

const SELECT_CLASSES =
  "rounded-lg border border-gray-300 bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:border-transparent";

export default function SchedulesPage() {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<ScheduleRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ScheduleRow | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [acting, setActing] = useState<boolean>(false);
  const [runsRefreshKey, setRunsRefreshKey] = useState<number>(0);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  const loadSchedules = async (orgId: string, status: string, showSpinner = true) => {
    try {
      if (showSpinner) setLoading(true);
      setError("");
      const data = await listEmailSchedules({
        organizationId: orgId,
        status: status || undefined,
      });
      setSchedules(data as unknown as ScheduleRow[]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      try {
        const data = (await listOrganizations()) as unknown as OrganizationRow[];
        setOrgs(data);
        if (data.length > 0 && data[0]) {
          setSelectedOrg(data[0]);
          await loadSchedules(data[0].id, "");
        } else {
          setLoading(false);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
        setLoading(false);
      }
    };
    init();
  }, []);

  const handleOrgChange = async (orgId: string) => {
    const org = selectCurrentOrganization(orgs, orgId);
    setSelectedOrg(org);
    if (org) await loadSchedules(org.id, statusFilter);
  };

  const handleFilterChange = async (status: string) => {
    setStatusFilter(status);
    if (selectedOrg) await loadSchedules(selectedOrg.id, status);
  };

  const refresh = async () => {
    if (selectedOrg) await loadSchedules(selectedOrg.id, statusFilter, false);
    setRunsRefreshKey((key) => key + 1);
  };

  const handleToggle = async (schedule: ScheduleRow) => {
    if (!selectedOrg || acting) return;
    setActing(true);
    setError("");
    try {
      if (schedule.status === "active") {
        await pauseEmailSchedule({ id: schedule.id, organizationId: selectedOrg.id });
        toast.showToast("Schedule paused.");
      } else {
        await resumeEmailSchedule({ id: schedule.id, organizationId: selectedOrg.id });
        toast.showToast("Schedule resumed.");
      }
      await refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setActing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedOrg || !pendingDelete) return;
    setDeleting(true);
    try {
      await deleteEmailSchedule({ id: pendingDelete.id, organizationId: selectedOrg.id });
      setPendingDelete(null);
      await refresh();
      toast.showToast("Schedule deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Recurring Schedules</h1>
          <p className="mt-1 text-sm text-gray-500">
            Cron-based emails that repeat in the time zone you choose. Each run consumes send quota
            like any other email.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {orgs.length > 1 && (
            <div className="relative">
              <i className="fa-solid fa-building absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
              <select
                value={selectedOrg?.id ?? ""}
                onChange={(event) => handleOrgChange(event.target.value)}
                className={`${SELECT_CLASSES} min-w-[180px]`}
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
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            disabled={!isAdmin}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" />
            Create schedule
          </Button>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {loading ? (
        <LoadingState className="py-16" />
      ) : (
        <Card>
          <Card.Header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-gray-900">Schedules</h2>
              {schedules.length > 0 && <Badge color="gray">{schedules.length}</Badge>}
            </div>
            <div className="relative">
              <i className="fa-solid fa-filter absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
              <select
                value={statusFilter}
                onChange={(event) => handleFilterChange(event.target.value)}
                className={SELECT_CLASSES}
                aria-label="Filter by status"
              >
                {STATUS_FILTER_OPTIONS.map((option) => (
                  <option key={option.value || "all"} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </Card.Header>
          <Card.Body>
            {schedules.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <i className="fa-regular fa-clock text-3xl text-gray-200" aria-hidden="true" />
                <p className="text-sm text-gray-500">
                  {statusFilter ? "No schedules match this filter." : "No recurring schedules yet."}
                </p>
                <p className="text-xs text-gray-500">
                  Create one to send the same email on a fixed cadence.
                </p>
                {isAdmin && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      setEditing(null);
                      setFormOpen(true);
                    }}
                  >
                    <i className="fa-solid fa-plus" aria-hidden="true" />
                    Create schedule
                  </Button>
                )}
              </div>
            ) : (
              <ScheduleTable
                schedules={schedules}
                isAdmin={isAdmin}
                onEdit={(schedule) => {
                  setEditing(schedule);
                  setFormOpen(true);
                }}
                onPause={handleToggle}
                onResume={handleToggle}
                onDelete={(schedule) => setPendingDelete(schedule)}
              />
            )}
          </Card.Body>
        </Card>
      )}

      {formOpen && selectedOrg && (
        <ScheduleFormModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          organizationId={selectedOrg.id}
          editing={editing}
          onSaved={refresh}
        />
      )}

      {selectedOrg && (
        <AutomationRunsCard
          organizationId={selectedOrg.id}
          schedules={schedules}
          isAdmin={isAdmin}
          refreshKey={runsRefreshKey}
          onChanged={refresh}
        />
      )}

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete schedule?"
        message={`"${pendingDelete?.name ?? ""}" and its upcoming runs will be removed. Emails already created by this schedule are kept. This cannot be undone.`}
        confirmLabel="Delete schedule"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
