"use client";

import { Badge, Table } from "@/components/ui";
import { formatFullDate, formatRelativeTime, formatTimeUntil } from "@/lib/format";
import { ADMIN_ONLY_HINT } from "@/lib/org-role";
import { ActionButton } from "../templates/ActionButton";
import {
  badgeToneForStatus,
  describeLastRun,
  formatRunCount,
  humanizeStatus,
  type ScheduleRow,
} from "./display";

interface ScheduleTableProps {
  schedules: ScheduleRow[];
  isAdmin: boolean;
  onEdit: (schedule: ScheduleRow) => void;
  onPause: (schedule: ScheduleRow) => void;
  onResume: (schedule: ScheduleRow) => void;
  onDelete: (schedule: ScheduleRow) => void;
}

export function ScheduleTable({
  schedules,
  isAdmin,
  onEdit,
  onPause,
  onResume,
  onDelete,
}: ScheduleTableProps) {
  const columns = [
    {
      key: "name",
      label: "Schedule",
      render: (_value: unknown, row: ScheduleRow) => (
        <div className="max-w-[280px]">
          <p className="truncate font-medium text-gray-900">{row.name}</p>
          <p className="truncate text-xs text-gray-500">
            {row.cronExpression} · {row.timeZone}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (_value: unknown, row: ScheduleRow) => (
        <Badge color={badgeToneForStatus(row.status)} dot>
          {humanizeStatus(row.status)}
        </Badge>
      ),
    },
    {
      key: "nextRunAt",
      label: "Next run",
      render: (value: unknown, row: ScheduleRow) =>
        value && row.status === "active" ? (
          <span className="text-gray-700" title={formatFullDate(String(value))}>
            {formatTimeUntil(String(value))}
          </span>
        ) : (
          <span className="text-gray-500">—</span>
        ),
    },
    {
      key: "lastRunAt",
      label: "Last run",
      render: (_value: unknown, row: ScheduleRow) => {
        const last = describeLastRun(row.lastRunAt, row.lastRunStatus, row.lastRunError);
        return (
          <div className="space-y-0.5">
            <Badge color={last.tone}>{last.label}</Badge>
            {row.lastRunAt && (
              <p className="text-xs text-gray-500" title={formatFullDate(row.lastRunAt)}>
                {formatRelativeTime(row.lastRunAt)}
              </p>
            )}
            {last.error && (
              <p className="max-w-[220px] truncate text-xs text-red-600" title={last.error}>
                {last.error}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: "runCount",
      label: "Runs",
      render: (_value: unknown, row: ScheduleRow) => (
        <span className="text-gray-700">{formatRunCount(row.runCount, row.maxRuns)}</span>
      ),
    },
    {
      key: "id",
      label: "Actions",
      render: (_value: unknown, row: ScheduleRow) => (
        <div className="flex items-center gap-1">
          {row.status === "active" ? (
            <ActionButton
              icon="fa-pause"
              label="Pause"
              onClick={() => onPause(row)}
              disabled={!isAdmin}
              hint={ADMIN_ONLY_HINT}
            />
          ) : (
            <ActionButton
              icon="fa-play"
              label="Resume"
              onClick={() => onResume(row)}
              disabled={!isAdmin || row.status === "completed"}
              hint={ADMIN_ONLY_HINT}
            />
          )}
          <ActionButton
            icon="fa-pen"
            label="Edit"
            onClick={() => onEdit(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
          <ActionButton
            icon="fa-trash"
            label="Delete"
            danger
            onClick={() => onDelete(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
        </div>
      ),
    },
  ];

  return <Table columns={columns} data={schedules} />;
}
