"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, ConfirmDialog, LoadingState, useToast } from "@/components/ui";
import {
  approveAutomationExecution,
  listAutomationExecutions,
  rejectAutomationExecution,
  type SerializedAutomationExecution,
} from "@/actions";
import { formatFullDate, formatRelativeTime } from "@/lib/format";
import { ADMIN_ONLY_HINT } from "@/lib/org-role";
import { badgeToneForExecution, humanizeExecutionStatus, type ScheduleRow } from "./display";

const RUN_LIMIT = 50;

interface AutomationRunsCardProps {
  organizationId: string;
  schedules: ScheduleRow[];
  isAdmin: boolean;
  refreshKey: number;
  onChanged: () => Promise<void>;
}

function sortRuns(runs: SerializedAutomationExecution[]): SerializedAutomationExecution[] {
  return [...runs].sort((left, right) => {
    const leftPending = left.status === "pending_approval" ? 0 : 1;
    const rightPending = right.status === "pending_approval" ? 0 : 1;
    if (leftPending !== rightPending) return leftPending - rightPending;
    return right.createdAt.localeCompare(left.createdAt);
  });
}

export function AutomationRunsCard({
  organizationId,
  schedules,
  isAdmin,
  refreshKey,
  onChanged,
}: AutomationRunsCardProps) {
  const [runs, setRuns] = useState<SerializedAutomationExecution[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [approving, setApproving] = useState<SerializedAutomationExecution | null>(null);
  const [rejecting, setRejecting] = useState<SerializedAutomationExecution | null>(null);
  const [acting, setActing] = useState<boolean>(false);

  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        setError("");
        const data = await listAutomationExecutions({
          organizationId,
          limit: RUN_LIMIT,
        });
        if (cancelled) return;
        setRuns(sortRuns(data as unknown as SerializedAutomationExecution[]));
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [organizationId, refreshKey]);

  const pendingCount = runs.filter((run) => run.status === "pending_approval").length;
  const approvingSchedule = approving
    ? (schedules.find((schedule) => schedule.id === approving.scheduleId) ?? null)
    : null;

  const handleApprove = async () => {
    if (!approving) return;
    setActing(true);
    setError("");
    try {
      await approveAutomationExecution({
        organizationId,
        executionId: approving.id,
      });
      toast.showToast("Automation run approved and sent.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "The approved run could not be sent");
    } finally {
      setApproving(null);
      setActing(false);
      await onChanged();
    }
  };

  const handleReject = async () => {
    if (!rejecting) return;
    setActing(true);
    setError("");
    try {
      await rejectAutomationExecution({
        organizationId,
        executionId: rejecting.id,
      });
      toast.showToast("Automation run rejected — nothing was sent.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "The run could not be rejected");
    } finally {
      setRejecting(null);
      setActing(false);
      await onChanged();
    }
  };

  return (
    <Card id="automation-runs">
      <Card.Header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-900">AI automation runs</h2>
          {pendingCount > 0 && <Badge color="yellow">{pendingCount} awaiting approval</Badge>}
        </div>
        <p className="text-xs text-gray-500">
          Newest first — no run is ever sent without a record.
        </p>
      </Card.Header>
      <Card.Body>
        {error && (
          <Alert variant="error" className="mb-4">
            {error}
          </Alert>
        )}

        {loading ? (
          <LoadingState className="py-8" />
        ) : runs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <i
              className="fa-solid fa-wand-magic-sparkles text-3xl text-gray-200"
              aria-hidden="true"
            />
            <p className="text-sm text-gray-500">No AI automation runs yet.</p>
            <p className="text-xs text-gray-500">
              Create a schedule with AI writing on to see each generated run here.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {runs.map((run) => (
              <li key={run.id} className="rounded-lg border border-gray-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {run.scheduleName ?? "Schedule"}
                    </p>
                    <p className="text-xs text-gray-500">
                      Due {formatFullDate(run.occurrenceAt)} · recorded{" "}
                      {formatRelativeTime(run.createdAt)}
                      {run.aiModel ? ` · ${run.aiModel}` : ""}
                    </p>
                  </div>
                  <Badge color={badgeToneForExecution(run.status)} dot>
                    {humanizeExecutionStatus(run.status)}
                  </Badge>
                </div>

                {run.subject && (
                  <p className="mt-2 truncate text-sm text-gray-800" title={run.subject}>
                    {run.subject}
                  </p>
                )}

                {run.body && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-gray-500">
                      Preview generated email
                    </summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-3 text-xs text-gray-700">
                      {run.body}
                    </pre>
                  </details>
                )}

                {run.error && (
                  <p className="mt-2 text-xs text-red-600" role="status">
                    {run.error}
                  </p>
                )}

                {run.status === "pending_approval" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => setApproving(run)}
                      disabled={!isAdmin || acting}
                      title={isAdmin ? undefined : ADMIN_ONLY_HINT}
                    >
                      <i className="fa-solid fa-paper-plane" aria-hidden="true" />
                      Approve &amp; send
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setRejecting(run)}
                      disabled={!isAdmin || acting}
                      title={isAdmin ? undefined : ADMIN_ONLY_HINT}
                    >
                      Reject
                    </Button>
                    {!isAdmin && <span className="text-xs text-gray-500">{ADMIN_ONLY_HINT}</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card.Body>

      <ConfirmDialog
        open={!!approving}
        title="Send this generated email?"
        message={`This sends the generated draft to ${
          approvingSchedule?.toAddresses.join(", ") ?? "the schedule's recipients"
        } from ${approvingSchedule?.fromAddress ?? "the schedule's sender"}. This cannot be undone.`}
        confirmLabel="Approve & send"
        loading={acting}
        onConfirm={handleApprove}
        onClose={() => setApproving(null)}
      />

      <ConfirmDialog
        open={!!rejecting}
        title="Reject this automation run?"
        message="The generated email is discarded and nothing is sent. The run stays in the history."
        confirmLabel="Reject run"
        loading={acting}
        onConfirm={handleReject}
        onClose={() => setRejecting(null)}
      />
    </Card>
  );
}
