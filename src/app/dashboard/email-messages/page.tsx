"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Badge,
  Button,
  Card,
  Table,
  Alert,
  LoadingState,
  Input,
  ToastProvider,
  useToast,
} from "@/components/ui";
import { listEmailMessages, listOrganizations, cancelScheduledEmail } from "@/actions";
import type { MessageStatus } from "@/lib/db/schema/enums";
import { selectCurrentOrganization } from "@/lib/current-organization";
import {
  formatCostMicros,
  formatFullDate,
  formatRelativeTime,
  formatShortDateTime,
  formatTimeUntil,
} from "@/lib/format";
import {
  type EmailMessageRow,
  type OrganizationRow,
  STATUS_FILTER_OPTIONS,
  badgeToneForStatus,
  humanizeStatus,
  isStalePendingReconciliation,
  isStuckSending,
} from "./display";
import { MessageDetailModal } from "./MessageDetailModal";

interface MessageFilters {
  status: string;
  tag: string;
}

const MESSAGE_LIST_LIMIT = 50;

const SELECT_CLASSES =
  "rounded-lg border border-gray-300 bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:border-transparent";

function StatCard({
  label,
  value,
  icon,
  iconTone,
}: {
  label: string;
  value: number;
  icon: string;
  iconTone: string;
}) {
  return (
    <Card className="px-4 py-3">
      <div className="flex items-center gap-3">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconTone}`}>
          <i className={`fa-solid ${icon} text-sm`} />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-500">{label}</p>
          <p className="text-lg font-semibold text-gray-900 leading-tight">{value}</p>
        </div>
      </div>
    </Card>
  );
}

export default function EmailMessagesPage() {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [messages, setMessages] = useState<EmailMessageRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [filters, setFilters] = useState<MessageFilters>({ status: "", tag: "" });
  const [tagDraft, setTagDraft] = useState<string>("");
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [offset, setOffset] = useState<number>(0);
  const [selectedMessage, setSelectedMessage] = useState<EmailMessageRow | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const toast = useToast();

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const data = (await listOrganizations()) as unknown as OrganizationRow[];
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
    let cancelled = false;
    const fetchMessages = async () => {
      try {
        setLoading(true);
        const data = (await listEmailMessages({
          organizationId: selectedOrg.id,
          status: (filters.status as MessageStatus) || undefined,
          tag: filters.tag || undefined,
          limit: MESSAGE_LIST_LIMIT,
          offset,
        })) as unknown as EmailMessageRow[];
        if (!cancelled) setMessages(data);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchMessages();
    return () => {
      cancelled = true;
    };
  }, [selectedOrg, filters, refreshTick, offset]);

  const commitTagFilter = () => {
    const tag = tagDraft.trim();
    if (tag !== filters.tag) {
      setFilters((prev) => ({ ...prev, tag }));
      setOffset(0);
    }
  };

  const handleCancelScheduled = async (messageId: string) => {
    if (!selectedOrg) return;
    setCancellingId(messageId);
    try {
      await cancelScheduledEmail({ id: messageId, organizationId: selectedOrg.id });
      setRefreshTick((tick) => tick + 1);
      toast.showToast("Scheduled email cancelled.", "success");
    } catch (err: unknown) {
      toast.showToast(
        err instanceof Error ? err.message : "Failed to cancel scheduled email",
        "error",
      );
    } finally {
      setCancellingId(null);
    }
  };

  const hasActiveFilters = filters.status !== "" || filters.tag !== "";
  const deliveredCount = messages.filter((m) => m.status === "delivered").length;
  const failedCount = messages.filter(
    (m) => m.status === "failed" || m.status === "bounced" || m.status === "all_providers_failed",
  ).length;
  const inFlightCount = messages.filter(
    (m) => m.status === "queued" || m.status === "sending" || m.status === "scheduled",
  ).length;

  const columns = [
    {
      key: "subject",
      label: "Message",
      render: (v: unknown, row: EmailMessageRow) => (
        <div className="max-w-[340px]">
          <p className="truncate font-medium text-gray-900">{row.subject || "(no subject)"}</p>
          <p className="truncate text-xs text-gray-500">
            {row.fromAddress}{" "}
            <i className="fa-solid fa-arrow-right-long mx-1 text-gray-300" aria-hidden="true" />{" "}
            {row.toAddresses[0] ?? "—"}
            {row.toAddresses.length > 1 && (
              <span className="ml-1 text-gray-500">+{row.toAddresses.length - 1} more</span>
            )}
          </p>
        </div>
      ),
    },
    {
      key: "tag",
      label: "Tag",
      render: (v: unknown) => (v ? <Badge color="indigo">{String(v)}</Badge> : "—"),
    },
    {
      key: "status",
      label: "Status",
      render: (v: unknown, row: EmailMessageRow) => (
        <div className="flex items-center gap-1.5">
          <Badge color={badgeToneForStatus(v as string)} dot>
            {humanizeStatus(String(v))}
          </Badge>
          {(isStuckSending(row) || isStalePendingReconciliation(row)) && (
            <Badge color="yellow" dot>
              Stale
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: "scheduledAt",
      label: "Scheduled for",
      render: (_v: unknown, row: EmailMessageRow) => {
        if (!row.scheduledAt) return <span className="text-gray-500">—</span>;
        return (
          <div className="space-y-0.5">
            <time
              dateTime={row.scheduledAt}
              title={formatFullDate(row.scheduledAt)}
              className="text-gray-700"
            >
              {formatShortDateTime(row.scheduledAt)}
            </time>
            {row.status === "scheduled" && (
              <p className="text-xs text-gray-500">{formatTimeUntil(row.scheduledAt)}</p>
            )}
          </div>
        );
      },
    },
    {
      key: "isTest",
      label: "Mode",
      render: (v: unknown) =>
        v ? <Badge color="yellow">Test</Badge> : <Badge color="green">Live</Badge>,
    },
    {
      key: "totalCostMicros",
      label: "Est. cost",
      render: (v: unknown) => (
        <span className="text-gray-600" title="Estimated provider cost — not a provider invoice">
          {formatCostMicros(v as string)}
        </span>
      ),
    },
    {
      key: "createdAt",
      label: "Sent",
      render: (v: unknown) => (
        <span className="text-gray-600" title={formatFullDate(v as string)}>
          {formatRelativeTime(v as string)}
        </span>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: EmailMessageRow) => (
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setSelectedMessage(row)}
            className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-[var(--color-accent)]"
            aria-label="View message details"
          >
            <i className="fa-solid fa-chevron-right text-xs" aria-hidden="true" />
          </button>
          {row.status === "scheduled" && (
            <button
              onClick={() => handleCancelScheduled(row.id)}
              disabled={cancellingId === row.id}
              className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-red-500 disabled:opacity-50 disabled:cursor-not-allowed"
              aria-label="Cancel scheduled email"
            >
              <i className="fa-solid fa-xmark text-xs" aria-hidden="true" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Delivery History</h1>
          <p className="text-sm text-gray-500 mt-1">
            Every send through your providers — delivery status, attempts and provider events.
          </p>
        </div>
        <Link href="/dashboard/email-messages/compose">
          <Button>
            <i className="fa-solid fa-pen-to-square" />
            Compose
          </Button>
        </Link>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {!loading && messages.length > 0 && (
        <div>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard
              label="Loaded"
              value={messages.length}
              icon="fa-envelope"
              iconTone="bg-indigo-50 text-indigo-600"
            />
            <StatCard
              label="Delivered"
              value={deliveredCount}
              icon="fa-circle-check"
              iconTone="bg-green-50 text-green-600"
            />
            <StatCard
              label="Failed / bounced"
              value={failedCount}
              icon="fa-circle-exclamation"
              iconTone="bg-red-50 text-red-600"
            />
            <StatCard
              label="In flight"
              value={inFlightCount}
              icon="fa-paper-plane"
              iconTone="bg-blue-50 text-blue-600"
            />
          </div>
          {messages.length >= MESSAGE_LIST_LIMIT && (
            <p className="mt-2 text-xs text-gray-500">
              Showing {offset + 1}–{offset + messages.length} — use the filters to narrow the view
              or page through the history.
            </p>
          )}
        </div>
      )}

      <Card className="px-4 py-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          {orgs.length > 1 && (
            <div className="relative">
              <i
                className="fa-solid fa-building absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"
                aria-hidden="true"
              />
              <select
                aria-label="Organization"
                value={selectedOrg?.id || ""}
                onChange={(e) => {
                  setSelectedOrg(selectCurrentOrganization(orgs, e.target.value));
                  setOffset(0);
                }}
                className={`${SELECT_CLASSES} min-w-[180px]`}
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="relative">
            <i
              className="fa-solid fa-filter absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"
              aria-hidden="true"
            />
            <select
              aria-label="Filter by status"
              value={filters.status}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, status: e.target.value }));
                setOffset(0);
              }}
              className={SELECT_CLASSES}
            >
              <option value="">All statuses</option>
              {STATUS_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative flex-1 lg:max-w-xs">
            <i
              className="fa-solid fa-tag absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"
              aria-hidden="true"
            />
            <Input
              aria-label="Filter by tag"
              placeholder="Filter by tag (press Enter)"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onBlur={commitTagFilter}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTagFilter();
              }}
              className="pl-9"
            />
          </div>

          <div className="flex items-center gap-2 lg:ml-auto">
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFilters({ status: "", tag: "" });
                  setTagDraft("");
                  setOffset(0);
                }}
              >
                <i className="fa-solid fa-xmark" />
                Clear
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setRefreshTick((tick) => tick + 1)}
              loading={loading}
            >
              <i className="fa-solid fa-rotate" />
              Refresh
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        {loading ? (
          <LoadingState className="py-16" />
        ) : (
          <>
            <Table
              columns={columns}
              data={messages}
              emptyMessage="No sends yet — compose your first email"
              emptyAction={
                <Link href="/dashboard/email-messages/compose">
                  <Button size="sm">
                    <i className="fa-solid fa-pen-to-square" aria-hidden="true" /> Compose
                  </Button>
                </Link>
              }
            />
            <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3">
              <p className="text-xs text-gray-500">
                {messages.length === 0
                  ? "No messages on this page"
                  : `Page ${Math.floor(offset / MESSAGE_LIST_LIMIT) + 1} — ${messages.length} shown`}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={offset === 0 || loading}
                  onClick={() => setOffset((current) => Math.max(0, current - MESSAGE_LIST_LIMIT))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={messages.length < MESSAGE_LIST_LIMIT || loading}
                  onClick={() => setOffset((current) => current + MESSAGE_LIST_LIMIT)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <MessageDetailModal message={selectedMessage} onClose={() => setSelectedMessage(null)} />
      <ToastProvider>{null}</ToastProvider>
    </div>
  );
}
